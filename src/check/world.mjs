/**
 * One life of the app: a `node:vm` context with the globals OneJS's bootstrap
 * gives a bundle, a panel, and a clock that moves only when a frame is run.
 */

import fs from "node:fs"
import path from "node:path"
import vm from "node:vm"
import { SourceMap } from "node:module"
import { makeElements, Rect } from "./elements.mjs"
import { Layout } from "./layout.mjs"
import { makeCS } from "./unity.mjs"
import { Unknowns } from "./unknown.mjs"

const FRAME_MS = 1000 / 60
// A bundle still evaluating after this long is in a loop that never ends.
const START_LIMIT_MS = 10000
// As in the bootstrap: these reach their own element only.
const STAYS = new Set(["pointerenter", "pointerleave", "mouseenter", "mouseleave", "focus", "blur", "geometrychanged"])

// UnityEngine.KeyCode's names for keys people call something else.
const KEY_NAMES = { enter: "Return", esc: "Escape", " ": "Space", spacebar: "Space", up: "UpArrow", down: "DownArrow", left: "LeftArrow", right: "RightArrow",
    arrowup: "UpArrow", arrowdown: "DownArrow", arrowleft: "LeftArrow", arrowright: "RightArrow", shift: "LeftShift", ctrl: "LeftControl", control: "LeftControl", alt: "LeftAlt" }
/** A key as KeyDownEvent names it: "Enter" is "Return", "1" is "Alpha1", "e" is "E". */
export function keyName(key) {
    if (/^[0-9]$/.test(key)) return `Alpha${key}`
    if (/^[a-z]$/i.test(key)) return key.toUpperCase()
    return KEY_NAMES[key.toLowerCase()] ?? key
}
// The input module's names, which are the Input System's, brought to the ones above.
const inputKey = (key) => keyName(String(key)).replace(/^(?:Digit|Numpad)(\d)$/, "Alpha$1")

export class World {
    /**
     * @param {{ code: string, map?: string, dir: string, size: { width: number, height: number },
     *   storage: Map<string, string>, log: Array<{ level: string, text: string }>, cs?: object, globals?: object }} options
     *   `cs` and `globals` are the app's own C#: types under CS, and what its JSRunner puts on globalThis.
     */
    constructor({ code, map, dir, size, storage, log, cs, globals }) {
        Object.assign(this, { code, dir, size, storage, log })
        this.sourceMap = map ? new SourceMap(JSON.parse(map)) : null
        this.time = 0
        this.frames = 0
        this.changes = 0
        this.nextHandle = 1
        this.byHandle = new Map()
        this.notes = new Set()
        this.focused = null
        this.captured = new Map()
        this.atFrameEnd = new Set()
        this.handlers = new Map()
        this.parents = new Map()
        this.held = new Set()
        this.pressed = new Set()
        this.released = new Set()
        this.pointer = { x: 0, y: 0, down: false, pressed: false, released: false }
        this.console = this.#console()
        this.unknowns = new Unknowns((type) => Object.assign(new elements.VisualElement(), { _type: type, __csType: type }))
        const elements = this.elements = makeElements(this)
        this.focusController = Object.defineProperty({ IgnoreEvent() {} }, "focusedElement", { get: () => this.focused })
        this.input = { bridge: this.#inputBridge() }
        this.root = new elements.VisualElement()
        this.root._rect = new Rect(0, 0, size.width, size.height)
        this.layout = new Layout(this)
        this.context = this.#context(cs, globals)
    }

    /** Something the app asked for that this check read and did not apply. */
    note(what) {
        this.notes.add(what)
    }

    /** A file the app names: beside it, or in its assets folder. */
    appFile(name) {
        return [name, path.join(this.dir, name), path.join(this.dir, "assets", name)].find((f) => path.isAbsolute(f) && fs.existsSync(f)) ?? null
    }

    // Logging

    #console() {
        const write = (level) => (...args) => this.log.push(this.#line(level, args))
        return { log: write("log"), info: write("log"), debug: write("log"), trace: write("log"), warn: write("warning"), error: write("error"),
            group() {}, groupCollapsed() {}, groupEnd() {}, table() {}, time() {}, timeEnd() {}, assert: (ok, ...args) => { if (!ok) write("error")(...args) } }
    }

    #line(level, args) {
        // A value this check made up, handed to React as text, is no fault of the app's.
        if (level === "error" && typeof args[0] === "string" && args[0].startsWith("Functions are not valid as a React child") && args.some((a) => String(a).includes("[C# "))) {
            level = "warning"
            args = ["A text on the screen comes from C# that is not known here, so it is missing from this report: %s", /\[C# ([^\]]+)\]/.exec(args.map(String).join(" "))[1]]
        }
        const parts = args.map((a) => this.#text(a))
        // React formats its warnings with %s and leaves the filling in to the console.
        let text = parts[0] ?? ""
        let next = 1
        if (typeof args[0] === "string") text = text.replace(/%[sdifoOc]/g, (code) => next >= parts.length ? code : code === "%c" ? (next++, "") : parts[next++])
        return { level, text: this.mapped([text, ...parts.slice(next)].join(" ").trim()) }
    }

    #text(value) {
        if (typeof value === "string") return value
        if (value && typeof value === "object" && typeof value.stack === "string") {
            const head = `${value.name ?? "Error"}: ${value.message}`
            return value.stack.startsWith(head) ? value.stack : `${head}\n${value.stack}`
        }
        try {
            return typeof value === "object" && value !== null && !value.__csHandle ? JSON.stringify(value) ?? String(value) : String(value)
        } catch {
            return Object.prototype.toString.call(value)
        }
    }

    /** Stack frames in the bundle, given as the app's own files and lines. */
    mapped(text) {
        if (!text.includes("app.js:")) return text
        return text.replace(/(?:\()?(?:\S*\/)?app\.js:(\d+):(\d+)\)?/g, (at, line, column) => {
            const entry = this.sourceMap?.findEntry(Number(line) - 1, Number(column) - 1)
            return entry?.originalSource ? `(${entry.originalSource}:${entry.originalLine + 1})` : at
        })
    }

    fail(where, error) {
        this.log.push({ level: "error", text: this.mapped(`${where}${this.#text(error)}`) })
    }

    // The globals

    #context(cs, given) {
        const { storage, root } = this
        this.raf = new Map()
        this.timers = new Map()
        this.immediates = new Map()
        this.teardown = []
        let id = 0
        const handleOf = (el) => {
            if (!el || !el.__csHandle) throw new Error("addEventListener: element must be a CS object")
            return el.__csHandle
        }
        const add = (map, item) => {
            map.set(++id, item)
            return id
        }
        const store = {
            getItem: (key) => storage.get(String(key)) ?? null,
            setItem: (key, value) => { storage.set(String(key), String(value)) },
            removeItem: (key) => { storage.delete(String(key)) },
            clear: () => storage.clear(),
            key: (i) => [...storage.keys()][i] ?? null,
            get length() { return storage.size },
        }
        const clear = (timer) => { this.timers.delete(timer) }
        const CS = makeCS(this, cs)
        const sheet = (text, name = "inline") => {
            this.layout.styles.add(name, String(text))
            this.changes++
            return true
        }
        const globals = {
            CS, __root: root, __isPlaying: true, __workingDir: this.dir, __wsContextId: 1, console: this.console,
            __eventAPI: {
                addEventListener: (el, type, f) => {
                    const h = handleOf(el)
                    if (!this.handlers.has(h)) this.handlers.set(h, new Map())
                    const types = this.handlers.get(h)
                    if (!types.has(type)) types.set(type, new Set())
                    types.get(type).add(f)
                },
                removeEventListener: (el, type, f) => { this.handlers.get(el?.__csHandle)?.get(type)?.delete(f) },
                removeAllEventListeners: (el) => { this.handlers.delete(el?.__csHandle) },
                listens: (el, types) => types.some((t) => this.handlers.get(el?.__csHandle)?.get(t)?.size > 0),
                setParent: (child, parent) => { if (child > 0 && parent > 0) this.parents.set(child, parent) },
                removeParent: (child) => { this.parents.delete(child) },
            },
            requestAnimationFrame: (f) => add(this.raf, f),
            cancelAnimationFrame: (n) => { this.raf.delete(n) },
            setTimeout: (f, delay, ...args) => add(this.timers, { f, args, due: this.time + (Number(delay) || 0) }),
            setInterval: (f, delay, ...args) => {
                const every = Math.max(Number(delay) || 0, 1)
                return add(this.timers, { f, args, every, due: this.time + every })
            },
            clearTimeout: clear, clearInterval: clear,
            setImmediate: (f, ...args) => add(this.immediates, () => f(...args)),
            clearImmediate: (n) => { this.immediates.delete(n) },
            queueMicrotask: (f) => queueMicrotask(() => this.guard("Microtask error: ", f)),
            performance: { now: () => this.time },
            localStorage: store, sessionStorage: store,
            compileStyleSheet: sheet,
            loadStyleSheet: (file) => {
                const found = this.appFile(file)
                if (!found) {
                    this.console.error(`loadStyleSheet: no file ${file}`)
                    return false
                }
                return sheet(fs.readFileSync(found, "utf8"), file)
            },
            removeStyleSheet: (name) => { this.changes++; return this.layout.styles.remove(name) },
            clearStyleSheets: () => 0,
            useExtensions() {}, releaseObject() {},
            __onTeardown: (f) => { if (!this.teardown.includes(f)) this.teardown.push(f) },
            readTextFile: async (file) => fs.readFileSync(path.resolve(this.dir, file), "utf8"),
            fileExists: (file) => fs.existsSync(path.resolve(this.dir, file)),
            fetch: (url) => {
                this.note(`fetch("${url}") (this check has no network, so it failed)`)
                return Promise.reject(new Error(`onejs-unity check has no network: ${url}`))
            },
            loadResourceAsync: async (name) => this.unknowns.value(`CS.UnityEngine.Resources.Load("${name}")`),
            URL, URLSearchParams, btoa, atob, AbortController, AbortSignal,
            onejs: { isPlaying: true, paths: { persistentData: "PersistentData", streamingAssets: "StreamingAssets", data: "Assets", temporaryCache: "TemporaryCache" } },
        }
        for (let n = 0; n <= 8; n++) globals[`__zaInvoke${n}`] = () => {
            this.note("the zero allocation input reader (it reads as nothing pressed)")
            return 0
        }
        const context = vm.createContext(Object.assign(globals, this.#runnerGlobals(), given))
        // QuickJS has no Intl, so code that needs it must fail here too.
        context.__now = () => START_OF_CLOCK + this.time
        vm.runInContext(`delete globalThis.Intl; delete globalThis.WebAssembly
            globalThis.Date = new Proxy(Date, {
                construct: (D, args) => args.length ? new D(...args) : new D(__now()),
                apply: (D) => new D(__now()).toString(),
                get: (D, key) => key === "now" ? __now : D[key],
            })`, context)
        return context
    }

    /** The objects the scene's JSRunner hands the app, by the declarations it writes for them. */
    #runnerGlobals() {
        const file = path.join(this.dir, "types", "jsrunner.d.ts")
        const found = {}
        if (!fs.existsSync(file)) return found
        for (const [, name, type] of fs.readFileSync(file, "utf8").matchAll(/^declare const (\w+): (CS\.[\w.]+)/gm)) {
            Object.defineProperty(found, name, { enumerable: true, get: () => this.unknowns.value(`${name} (${type}, from JSRunner)`) })
        }
        return found
    }

    #inputBridge() {
        const { held, pressed, released, pointer } = this
        const known = {
            GetKeyDown: (k) => held.has(inputKey(k)),
            GetKeyPressed: (k) => pressed.has(inputKey(k)),
            GetKeyReleased: (k) => released.has(inputKey(k)),
            GetAnyKeyDown: () => held.size > 0,
            GetAnyKeyPressed: () => pressed.size > 0,
            GetKeysPressed: () => [...pressed].join(","),
            GetModifiers: () => 0,
            GetMousePositionX: () => pointer.x,
            GetMousePositionY: () => this.size.height - pointer.y,
            GetMouseButtons: () => pointer.down ? 1 : 0,
            GetMouseButtonsPressed: () => pointer.pressed ? 1 : 0,
            GetMouseButtonsReleased: () => pointer.released ? 1 : 0,
            IsMouseOverUI: () => false, GetTouchOverUI: () => false, IsMouseLocked: () => false, LockMouse() {}, UnlockMouse() {},
            GetPointerType: () => "mouse", PointerTypes: true,
            IsGamepadConnected: () => false,
            SetPointerMoveEventsEnabled() {}, SetRumble() {}, StopRumble() {}, PauseHaptics() {}, ResumeHaptics() {},
            GetZeroAllocBindingIds: () => new Proxy({}, { get: () => 0 }),
        }
        // No gamepad and no touch: every count, stick and trigger reads 0.
        const still = /^Get(MouseDelta|Scroll|Gamepad|LeftStick|RightStick|LeftTrigger|RightTrigger|Touch)/
        return new Proxy(known, {
            get: (t, key) => {
                if (key in t || typeof key === "symbol") return t[key]
                if (still.test(key)) return () => 0
                return this.unknowns.value(`CS.OneJS.Input.InputBridge.${key}`)
            },
        })
    }

    // Running

    /** Calls into the app; what it throws is an app error, as in OneJS. */
    guard(where, f) {
        try {
            return f()
        } catch (e) {
            this.fail(where, e)
        }
    }

    /** Evaluates the bundle. False when it threw. */
    start() {
        try {
            new vm.Script(this.code, { filename: "app.js" }).runInContext(this.context, { timeout: START_LIMIT_MS })
            const app = vm.runInContext("typeof __exports === 'undefined' ? null : __exports", this.context)
            if (typeof app?.onPlay === "function") this.guard("onPlay: ", () => app.onPlay())
            return true
        } catch (e) {
            this.fail("", e)
            return false
        }
    }

    /** Runs the app's way out, as a hot reload does before the next life starts. */
    stop() {
        for (const f of this.teardown.splice(0).reverse()) this.guard("Teardown hook error: ", f)
        this.raf.clear()
        this.timers.clear()
        this.immediates.clear()
    }

    /** One frame: callbacks and timers, the promises they started, then layout. */
    async frame() {
        this.time += FRAME_MS
        this.frames++
        if (this.frames === 1) this.dispatch(this.root, "viewportchange", { width: this.size.width, height: this.size.height })
        const raf = [...this.raf]
        for (const [id, f] of raf) if (this.raf.delete(id)) this.guard("RAF callback error: ", () => f(this.time))
        const due = [...this.timers].filter(([, t]) => t.due <= this.time).sort((a, b) => a[1].due - b[1].due || a[0] - b[0])
        for (const [id, t] of due) {
            if (!this.timers.has(id)) continue
            if (t.every) t.due = Math.max(t.due + t.every, this.time)
            else this.timers.delete(id)
            this.guard(t.every ? "Interval callback error: " : "Timeout callback error: ", () => t.f(...t.args))
            if (due.length > 1) await turn()
        }
        await this.settle()
        for (const el of this.atFrameEnd) this.guard("ListView rows: ", () => el._endOfFrame())
        this.atFrameEnd.clear()
        this.place()
        if (this.focused?.__csHandle !== this.lastFocused) {
            this.lastFocused = this.focused?.__csHandle
            this.dispatch(this.root, "focuschange", {})
        }
        await this.settle()
    }

    /** Lets promises and setImmediate, which React's scheduler runs on, finish. */
    async settle() {
        await turn()
        for (let round = 0; this.immediates.size > 0 && round < 100; round++) {
            for (const [id, f] of [...this.immediates]) if (this.immediates.delete(id)) this.guard("setImmediate callback error: ", f)
            await turn()
        }
    }

    place() {
        if (this.placedAt === this.changes) return
        const moved = this.layout.run()
        this.placedAt = this.changes
        for (const [el, old] of moved) {
            const rect = ({ x, y, width, height }) => ({ x, y, width, height })
            if (this.handlers.get(el.__csHandle)?.has("geometrychanged")) this.dispatch(el, "geometrychanged", { oldRect: rect(old), newRect: rect(el._rect) })
        }
    }

    /** Runs frames until nothing has changed for ten, at most `max`. False when it never came to rest. */
    async untilQuiet(max = 120) {
        for (let still = 0, n = 0; n < max; n++) {
            const before = this.changes
            await this.frame()
            still = this.changes === before ? still + 1 : 0
            if (still >= 10) return true
        }
        return false
    }

    // Events

    /** Sends an event as the bridge does: to the element, then up its parents. Returns true when it was prevented. */
    dispatch(el, type, data = {}) {
        const target = el.__csHandle
        const { byHandle } = this
        const event = {
            ...data, type, target, currentTarget: target, defaultPrevented: false, propagationStopped: false,
            preventDefault() { this.defaultPrevented = true },
            stopPropagation() { this.propagationStopped = true },
            get localX() { return this.x - (byHandle.get(this.currentTarget)?._rect.x ?? 0) },
            get localY() { return this.y - (byHandle.get(this.currentTarget)?._rect.y ?? 0) },
        }
        for (let at = target; at; at = STAYS.has(type) ? 0 : this.parents.get(at)) {
            event.currentTarget = at
            for (const f of [...this.handlers.get(at)?.get(type) ?? []]) this.guard("Event handler error: ", () => f(event))
            if (event.propagationStopped) break
        }
        return event.defaultPrevented
    }

    /** The nearest element JS can hear from: the parts inside a control answer as the control. */
    heard(el) {
        for (let e = el; e; e = e._up) if (this.parents.has(e.__csHandle) || this.handlers.has(e.__csHandle)) return e
        return this.root
    }

    focus(el) {
        const old = this.focused
        if (old === el) return
        this.focused = el
        this.changes++
        if (old) for (const type of ["blur", "focusout"]) this.dispatch(old, type)
        if (el && this.focused === el) for (const type of ["focus", "focusin"]) this.dispatch(el, type)
    }

    capture(el, id) {
        this.captured.set(id, el.__csHandle)
        this.dispatch(el, "pointercapture", { pointerId: id })
    }

    release(el, id) {
        if (this.captured.get(id) !== el.__csHandle) return
        this.captured.delete(id)
        this.dispatch(el, "pointercaptureout", { pointerId: id })
    }

    /** Whether it and everything it is in are displayed. Opacity 0 still takes presses in UI Toolkit. */
    shown(el) {
        for (let e = el; e; e = e._up) if (e._computed?.display === "none" || e._inline.display === "none") return false
        return el._computed?.visibility !== "hidden"
    }

    /** The element a press at this point reaches. */
    pick(x, y, el = this.root) {
        if (el._computed?.display === "none") return null
        const inside = el._rect.Contains({ x, y })
        if (!inside && el._computed?.overflow === "hidden") return null
        for (let i = el._kids.length - 1; i >= 0; i--) {
            const hit = this.pick(x, y, el._kids[i])
            if (hit) return hit
        }
        return inside && el.pickingMode === 0 && el._computed?.visibility !== "hidden" ? el : null
    }

    /** Every element under the root, in order. */
    all(el = this.root, into = []) {
        for (const kid of el._kids) {
            into.push(kid)
            this.all(kid, into)
        }
        return into
    }

    focusables() {
        return this.all().filter((el) => el.canGrabFocus)
    }

    /**
     * Where an arrow key takes the focus: the nearest control in the strip the
     * focused one sweeps that way, or, with none, the far end of that strip.
     * This follows UI Toolkit's rule, not its code.
     */
    toward(direction) {
        const stops = this.focusables()
        if (stops.length === 0) return null
        const from = this.focused
        if (direction === "next" || direction === "previous") {
            const step = direction === "next" ? 1 : -1
            const at = from ? stops.indexOf(from) : step > 0 ? -1 : 0
            return stops[(at + step + stops.length) % stops.length]
        }
        if (!from) return stops[0]
        const a = from._rect
        const flat = direction === "left" || direction === "right"
        const back = direction === "left" || direction === "up"
        const start = (r) => flat ? (back ? -r.xMax : r.x) : (back ? -r.yMax : r.y)
        const side = (r) => Math.abs(flat ? r.center.y - a.center.y : r.center.x - a.center.x)
        const strip = stops.filter((el) => el !== from && el._rect.width > 0 && el._rect.height > 0 &&
            (flat ? el._rect.y < a.yMax + 1 && el._rect.yMax > a.y - 1 : el._rect.x < a.xMax + 1 && el._rect.xMax > a.x - 1))
        const nearest = (list) => list.sort((p, q) => start(p._rect) - start(q._rect) || side(p._rect) - side(q._rect))[0]
        return nearest(strip.filter((el) => start(el._rect) > start(a))) ?? nearest(strip) ?? null
    }
}

// The moment every run starts at, so two runs of one app print the same thing.
const START_OF_CLOCK = Date.UTC(2026, 0, 1, 12)

const turn = () => new Promise((resolve) => setImmediate(resolve))
