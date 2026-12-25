/** What a check script drives the app with. See "Checking without Unity" in the README. */

import { answersPresses, describe, label, nameOf, inScroll, textsIn, visible } from "./screen.mjs"
import { keyName, World } from "./world.mjs"

const MOVES = { UpArrow: "up", DownArrow: "down", LeftArrow: "left", RightArrow: "right", Tab: "next" }
const DIRECTIONS = ["up", "down", "left", "right", "next", "previous"]

export class App {
    #options
    #busy = null

    constructor(options) {
        this.#options = options
        this.log = options.log
        /** Expectations that did not hold, in words. */
        this.failures = []
        this.expectations = 0
        this.restless = false
        this.world = null
    }

    /** What the app logged as an error, and what it threw. */
    get errors() {
        return this.log.filter((l) => l.level === "error").map((l) => l.text)
    }

    /** Starts the app and waits for it to come to rest. */
    async mount() {
        this.world = new World(this.#options)
        this.world.start()
        this.restless = !await this.world.untilQuiet()
    }

    /** One action at a time: one started before the last ended was missing its await. */
    async #act(what, f) {
        if (this.#busy) throw new Error(`app.${what} was called before app.${this.#busy} ended. Put await before app.${this.#busy}.`)
        this.#busy = what
        try {
            return await f()
        } finally {
            this.#busy = null
        }
    }

    #read(what) {
        if (this.#busy) throw new Error(`app.${what} was read before app.${this.#busy} ended. Put await before app.${this.#busy}.`)
        return this.world
    }

    // Reading

    /** Every visible text, top to bottom of the tree. */
    texts() {
        const world = this.#read("texts()")
        return world.all().filter((el) => el._isText && el._text && visible(world, el)).map((el) => el._text)
    }

    /** The first visible element with this text (whole, else in part), or for which the function is true. Null when there is none. */
    find(what) {
        const world = this.#read("find()")
        const el = this.#seek(what)
        return el ? describe(world, el) : null
    }

    focusables() {
        const world = this.#read("focusables()")
        return world.focusables().filter((el) => visible(world, el)).map((el) => describe(world, el))
    }

    focused() {
        const world = this.#read("focused()")
        return world.focused ? describe(world, world.focused) : null
    }

    expect(condition, words = "an expectation") {
        this.expectations++
        if (!condition) this.failures.push(words)
        return !!condition
    }

    #seek(what) {
        const world = this.world
        const seen = world.all().filter((el) => visible(world, el))
        if (typeof what === "function") return seen.find((el) => what(describe(world, el))) ?? null
        if (what?.element) return what.element
        const texts = seen.filter((el) => el._isText || el._value !== undefined)
        return texts.find((el) => el._text === what || (el._value !== undefined && nameOf(el) === what)) ?? texts.find((el) => el._text.includes(what)) ?? null
    }

    // Acting

    /** A key pressed and let go: keydown, the navigation event Unity makes of it, keyup. */
    key(key) {
        return this.#act(`key("${key}")`, async () => {
            const world = this.world, name = keyName(key)
            const target = () => world.heard(world.focused ?? world.root)
            const data = { keyCode: 0, key: name, char: key.length === 1 ? key : "", shift: false, ctrl: false, alt: false, meta: false }
            world.held.add(name)
            world.pressed.add(name)
            world.dispatch(target(), "keydown", data)
            if (MOVES[name]) this.#move(MOVES[name])
            if (name === "Return" || name === "KeypadEnter" || name === "Space") this.#submit()
            if (name === "Escape") world.dispatch(target(), "navigationcancel")
            await world.frame()
            world.pressed.clear()
            world.held.delete(name)
            world.released.add(name)
            world.dispatch(target(), "keyup", { ...data, char: "" })
            await world.frame()
            world.released.clear()
            await world.untilQuiet()
        })
    }

    /** A step of a gamepad's stick or of an arrow key: "up", "down", "left", "right", "next" or "previous". */
    move(direction) {
        return this.#act(`move("${direction}")`, async () => {
            if (!DIRECTIONS.includes(direction)) throw new Error(`app.move takes one of ${DIRECTIONS.join(", ")}, not ${JSON.stringify(direction)}.`)
            this.#move(direction)
            await this.world.untilQuiet()
        })
    }

    #move(direction) {
        const world = this.world
        if (world.dispatch(world.heard(world.focused ?? world.root), "navigationmove", { direction })) return
        const to = world.toward(direction)
        if (to) to.Focus()
    }

    /** Enter, or a gamepad's south button, on the focused element. A native Button raises no click for it, as in OneJS. */
    submit() {
        return this.#act("submit()", async () => {
            this.#submit()
            await this.world.untilQuiet()
        })
    }

    #submit() {
        const world = this.world, el = world.focused
        if (!world.dispatch(world.heard(el ?? world.root), "navigationsubmit")) el?._click?.()
    }

    /** A press and release in the middle of an element. */
    click(what) {
        return this.#act("click()", async () => {
            const world = this.world
            const found = this.#seek(what)
            const said = typeof what === "string" ? JSON.stringify(what) : "that"
            if (!found) throw new Error(`app.click: nothing visible matches ${said}. Texts: ${this.world.all().flatMap((el) => el._isText && el._text && visible(world, el) ? [JSON.stringify(el._text)] : []).slice(0, 20).join(", ")}`)
            let el = found
            while (el._up && !(answersPresses(world, el) || el.focusable || el._click)) el = el._up
            if (el === world.root) el = found
            if (!el.enabledInHierarchy) throw new Error(`app.click: ${label(el)} is disabled.`)
            const scroll = inScroll(el)
            if (scroll) {
                scroll.ScrollTo(el)
                await world.frame()
            }
            const { x, y } = el._rect.center
            const hit = world.pick(x, y)
            if (!hit || !el.Contains(hit)) {
                this.log.push({ level: "warning", text: `app.click(${said}): by this check's layout, a press there reaches ${hit ? label(hit) : "nothing"}. The click was sent to ${label(el)} all the same.` })
            }
            const target = world.heard(hit && el.Contains(hit) ? hit : el)
            const at = { x, y, button: 0, pointerId: 0 }
            Object.assign(world.pointer, { x, y, down: true, pressed: true })
            world.dispatch(target, "pointerenter", at)
            const kept = world.dispatch(target, "pointerdown", at)
            world.dispatch(target, "mousedown", { x, y, button: 0 })
            if (!kept) {
                let stop = el
                while (stop && !stop.canGrabFocus) stop = stop._up
                world.focus(stop ?? null)
            }
            await world.frame()
            Object.assign(world.pointer, { down: false, pressed: false, released: true })
            world.dispatch(target, "pointerup", at)
            world.dispatch(target, "mouseup", { x, y, button: 0 })
            if (!world.dispatch(target, "click", at)) el._click?.()
            world.dispatch(target, "pointerleave", at)
            await world.frame()
            world.pointer.released = false
            await world.untilQuiet()
        })
    }

    /** Gives a field a value as the player would: a TextField's text, a Slider's number, a Toggle's true or false. */
    change(what, value) {
        return this.#act("change()", async () => {
            const el = this.#seek(typeof what === "string" ? (e) => e.value !== undefined && (e.text === what || e.name === what) : what)
            if (!el || el._value === undefined) throw new Error(`app.change: no field matches ${typeof what === "string" ? JSON.stringify(what) : "that"}.`)
            el.value = value
            await this.world.untilQuiet()
        })
    }

    /** Runs frames, 60 to the second. */
    frames(n = 1) {
        return this.#act(`frames(${n})`, async () => { for (let i = 0; i < n; i++) await this.world.frame() })
    }

    /** Moves the app's clock on. Nothing really waits. */
    wait(ms) {
        return this.#act(`wait(${ms})`, async () => {
            for (const end = this.world.time + ms; this.world.time < end;) await this.world.frame()
        })
    }

    /** Ends this run of the app and starts another with the same localStorage. */
    reload() {
        return this.#act("reload()", async () => {
            this.world.stop()
            const old = this.world
            await this.mount()
            for (const note of old.notes) this.world.notes.add(note)
            for (const path of old.unknowns.paths) this.world.unknowns.paths.add(path)
        })
    }

    /** The texts inside an element `find` gave. */
    textsIn(found) {
        return textsIn(found.element)
    }
}
