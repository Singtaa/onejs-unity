import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { execFile } from "child_process"
import { createRequire } from "module"
import fs from "fs"
import os from "os"
import path from "path"
import { fileURLToPath } from "url"

/**
 * `onejs-unity check` as an agent runs it: the command, a real build, its exit
 * code and its words. The apps make elements through CS as the reconciler
 * does, since this package installs no onejs-react.
 */

const here = path.dirname(fileURLToPath(import.meta.url))
const cli = path.join(here, "..", "cli.mjs")
const esbuildDir = path.dirname(createRequire(import.meta.url).resolve("esbuild/package.json"))
let dir = ""
let made = 0

beforeAll(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "onejs-check-")) })
afterAll(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }))

// What every app below starts with: elements the way onejs-elements makes them.
const KIT = `
const UI = CS.UnityEngine.UIElements
const make = (type, { text, style, on = {}, ...props } = {}, parent = __root) => {
    const el = new UI[type]()
    if (text !== undefined) el.text = text
    if (style) CS.OneJS.StyleBridge.ApplyStyles(el, style)
    for (const type in on) __eventAPI.addEventListener(el, type, on[type])
    Object.assign(el, props)
    CS.OneJS.NodeBridge.Add(parent.__csHandle, el.__csHandle)
    __eventAPI.setParent(el.__csHandle, parent.__csHandle)
    return el
}
`

function makeApp(code: string, files: Record<string, string | Buffer> = {}): string {
    const root = path.join(dir, `app${made++}`, "~")
    fs.mkdirSync(path.join(root, "node_modules"), { recursive: true })
    fs.symlinkSync(esbuildDir, path.join(root, "node_modules", "esbuild"), "junction")
    fs.writeFileSync(path.join(root, "package.json"), "{}\n")
    fs.writeFileSync(path.join(root, "esbuild.config.mjs"),
        `export default { entryPoints: ["index.ts"], bundle: true, outfile: "../app.js.txt", format: "iife", globalName: "__exports", logLevel: "silent" }\n`)
    fs.writeFileSync(path.join(root, "index.ts"), KIT + code)
    for (const name in files) fs.writeFileSync(path.join(root, name), files[name])
    return root
}

function run(root: string, ...args: string[]): Promise<{ code: number, out: string }> {
    return new Promise((resolve) => {
        execFile(process.execPath, [cli, "check", ...args], { cwd: root }, (e, stdout, stderr) => {
            resolve({ code: e ? Number(e.code) : 0, out: stdout + stderr })
        })
    })
}

const COUNTER = `
let n = Number(localStorage.getItem("n") ?? 0)
const words = make("Label", { text: "Count " + n })
const add = () => { n++; localStorage.setItem("n", String(n)); words.text = "Count " + n }
make("Button", { text: "Add one", on: { click: add, navigationsubmit: add } })
make("Button", { text: "Other" })
`

describe("onejs-unity check", () => {
    it("passes an app that is fine, shows its screen, and writes no bundle", async () => {
        const root = makeApp(COUNTER)
        const { code, out } = await run(root)
        expect(out).toMatch(/^OK {2}/)
        expect(out).toContain(`"Count 0"`)
        expect(out).toMatch(/\[Button "Add one"\] \d+x\d+ at \d+,\d+/)
        expect(out).not.toContain("not known here")
        expect(code).toBe(0)
        expect(fs.existsSync(path.join(root, "..", "app.js.txt"))).toBe(false)
    })

    it("fails an app that throws while it starts, and names the file and line", async () => {
        const { code, out } = await run(makeApp(`function boom() {\n    throw new Error("no such item")\n}\nboom()`))
        expect(code).toBe(1)
        expect(out).toContain("Error: no such item")
        expect(out).toMatch(/index\.ts:\d+/)
    })

    it.each([
        ["an event handler", `make("Button", { text: "x" }); __eventAPI.addEventListener(__root, "viewportchange", () => { throw new Error("late") })`],
        ["a timer", `make("Button", { text: "x" }); setTimeout(() => { throw new Error("late") }, 50)`],
        ["a promise", `make("Button", { text: "x" }); Promise.reject(new Error("late"))`],
        ["console.error", `make("Button", { text: "x" }); console.error("late")`],
        ["Intl, which QuickJS lacks", `make("Button", { text: "x" }); try { new Intl.NumberFormat() } catch (e) { console.error("late", e) }`],
    ])("fails an app whose error comes from %s", async (_, code) => {
        const result = await run(makeApp(code))
        expect(result.out).toContain("late")
        expect(result.code).toBe(1)
    })

    it("exits 3 when the app mounts nothing, and 1 when it does not build", async () => {
        const empty = await run(makeApp(`console.log("hello")`))
        expect(empty.out).toContain("NOTHING MOUNTED")
        expect(empty.code).toBe(3)
        const broken = await run(makeApp(`const = 1`))
        expect(broken.code).toBe(1)
        expect(broken.out).toContain("Expected identifier")
    })

    it("reports a control with no size, one off the screen, and leaves a good one alone", async () => {
        const { out, code } = await run(makeApp(`
            make("Button", { text: "Gone", style: { height: 0, paddingTop: 0, paddingBottom: 0, borderTopWidth: 0, borderBottomWidth: 0 } })
            make("Button", { text: "Away", style: { position: "Absolute", left: 900, top: 10 } })
            make("Button", { text: "Edge", style: { position: "Absolute", left: 780, top: 10, width: 60 } })
            make("Button", { text: "Good" })
        `), "--size", "800x600")
        expect(out).toMatch(/no size: \[Button "Gone"\] \d+x0/)
        expect(out).toMatch(/ {2}outside the screen: \[Button "Away"\]/)
        expect(out).toContain(`partly outside the screen: [Button "Edge"]`)
        expect(out).toContain("layout (3)")
        expect(code).toBe(0)
    })

    it("lists C# it does not know, and the app goes on", async () => {
        const { code, out } = await run(makeApp(`
            const score = CS.GameManager.Instance.Score + 1
            const el = make("Label", { text: "Score " + score })
            el.shimmer = 3
            for (const item of CS.GameManager.Items) make("Label", { text: "never" })
        `))
        expect(out).toMatch(/not known here \(3\).*CS\.GameManager\.Instance\.Score, CS\.GameManager\.Items, Label\.shimmer/)
        expect(out).toContain(`"Score 1"`)
        expect(code).toBe(0)
    })

    it("gives the app the C# and the globals a script stands in for", async () => {
        const root = makeApp(`make("Label", { text: CS.GameManager.Title + " " + level })`, {
            "t.mjs": `export const cs = { GameManager: { Title: "Keep" } }\nexport const globals = { level: 4 }\nexport default (app) => { app.expect(app.find("Keep 4"), "both are read") }`,
        })
        const { code, out } = await run(root, "--script", "t.mjs")
        expect(out).toContain("1 of 1 expectations held")
        expect(out).not.toContain("not known here")
        expect(code).toBe(0)
    })

    it("drives the app: click, keys, focus, the clock and a reload that keeps localStorage", async () => {
        const root = makeApp(`${COUNTER}
            __eventAPI.addEventListener(__root, "keydown", (e) => { if (e.key === "Alpha1") words.text = "One" })
            setTimeout(() => make("Label", { text: "Later" }), 60000)
        `, {
            "t.mjs": `export default async (app) => {
                app.expect(app.focused() === null, "nothing has the focus at first")
                await app.click("Add one")
                app.expect(app.find("Count 1"), "a click counts")
                app.expect(app.focused().text === "Add one", "a click focuses")
                await app.key("Enter")
                await app.submit()
                app.expect(app.find("Count 3"), "Enter and submit count")
                await app.move("down")
                app.expect(app.focused().text === "Other", "down moves the focus")
                await app.key("ArrowUp")
                app.expect(app.focused().text === "Add one", "the up arrow moves it back")
                await app.key("1")
                app.expect(app.texts().includes("One"), "a key arrives by Unity's name")
                app.expect(!app.find("Later"), "a minute has not passed")
                await app.wait(60000)
                app.expect(app.find("Later"), "a minute has passed")
                await app.reload()
                app.expect(app.find("Count 3") && !app.find("Later"), "a reload keeps what was saved, and only that")
                app.expect(app.focusables().length === 2 && app.errors.length === 0, "two controls, no errors")
            }`,
        })
        const { code, out } = await run(root, "--script", "t.mjs")
        expect(out).toContain("11 of 11 expectations held")
        expect(code).toBe(0)
    })

    it.each([
        ["an expectation that does not hold", `app.expect(app.find("Count 9"), "nine")`, "nine"],
        ["a click on what is not there", `await app.click("Buy")`, `nothing visible matches "Buy"`],
        ["a missing await", `app.click("Add one"); app.texts()`, "Put await before app.click()"],
        ["an error after a click", `await app.click("Add one"); await app.click("Bad")`, "handler broke"],
        ["a disabled control", `await app.click("Off")`, "is disabled"],
    ])("a script fails the run on %s", async (_, line, words) => {
        const root = makeApp(`${COUNTER}
            make("Button", { text: "Bad", on: { click: () => { throw new Error("handler broke") } } })
            make("Button", { text: "Off" }).SetEnabled(false)
        `, { "t.mjs": `export default async (app) => { ${line} }` })
        const { code, out } = await run(root, "--script", "t.mjs")
        expect(out).toContain(words)
        expect(code).toBe(1)
    })

    it("fills in a field, and refuses one that is not there", async () => {
        const app = `const field = make("TextField", { label: "Name" }); const l = make("Label", { text: "" })
            __eventAPI.addEventListener(field, "change", (e) => { l.text = "Hello " + e.value })`
        const good = await run(makeApp(app, { "t.mjs": `export default async (app) => { await app.change("Name", "Ada"); app.expect(app.find("Hello Ada"), "greets") }` }), "--script", "t.mjs")
        expect(good.out).toContain("1 of 1 expectations held")
        const bad = await run(makeApp(app, { "t.mjs": `export default async (app) => { await app.change("Age", 3) }` }), "--script", "t.mjs")
        expect(bad.out).toContain(`no field matches "Age"`)
        expect(bad.code).toBe(1)
    })

    it("says when a press would reach something else", async () => {
        const root = makeApp(`${COUNTER}make("VisualElement", { style: { position: "Absolute", left: 0, top: 0, right: 0, bottom: 0 }, name: "veil" })`,
            { "t.mjs": `export default async (app) => { await app.click("Add one") }` })
        const { out } = await run(root, "--script", "t.mjs")
        expect(out).toMatch(/a press there reaches \[View #veil\]/)
    })

    it("applies the bundle's USS to layout, and lists what it could not", async () => {
        const root = makeApp(`
            compileStyleSheet(\`
                :root { --gap: 40px; }
                .box { position: absolute; left: var(--gap); top: 10px; width: 50%; height: 30px; }
                .panel > .box { height: 60px; }
                .box:hover { width: 1px; }
                .odd { width: 3em; min-width: var(--none); }
                .box::before { width: 2px; }
            \`, "main.uss")
            const panel = make("VisualElement", { style: { width: 400, height: 200 } })
            panel.AddToClassList("panel")
            make("Button", { text: "A" }).AddToClassList("box")
            make("Button", { text: "B" }, panel).AddToClassList("box")
            make("Button", { text: "C" }).AddToClassList("odd")
        `)
        const { out } = await run(root, "--size", "1000x500")
        // The control's own theme margin of 1 and 3 is added to its place.
        expect(out).toContain(`[Button "A"] 500x30 at 43,11`)
        expect(out).toContain(`[Button "B"] 200x60 at 43,11`)
        expect(out).toContain("main.uss: selector .box::before")
        expect(out).toContain("width: 3em")
        expect(out).toContain("min-width: var(--none) (no value for the variable)")
    })

    it("measures text with the app's own font file, and only then says it does not fit", async () => {
        const app = (font: string) => `
            const make2 = (text, width) => make("Label", { text, style: { position: "Absolute", width, fontSize: 20, whiteSpace: "NoWrap", paddingLeft: 0, paddingRight: 0, ${font} } })
            make2("aaaaaaaaaa", 90)
            make2("aaaa", 90)
            make("Label", { text: "aa aa aa", style: { position: "Absolute", width: 30, height: 20, fontSize: 20, paddingLeft: 0, paddingRight: 0, ${font} } })
        `
        // Every glyph half an em wide: ten of them at 20 px are 100.
        const own = await run(makeApp(app(`unityFontDefinition: CS.UnityEngine.TextCore.Text.FontAsset.CreateFontAsset(new CS.UnityEngine.Font("half.ttf"))`), { "half.ttf": halfEmFont() }))
        expect(own.out).toContain(`text too wide: "aaaaaaaaaa" needs 100, has 90`)
        expect(own.out).toMatch(/text too tall: "aa aa aa" needs \d+, has 18/)
        expect(own.out).toContain("layout (2)")
        const none = await run(makeApp(app("")))
        expect(none.out).not.toContain("text too")
    })

    it("says when the app never comes to rest", async () => {
        const { code, out } = await run(makeApp(`const l = make("Label", { text: "0" }); let i = 0; setInterval(() => { l.text = String(++i) }, 10)`))
        expect(out).toContain("still changing after 120 frames")
        expect(code).toBe(0)
        expect((await run(makeApp(COUNTER))).out).not.toContain("still changing")
    })

    it("names the network call it did not make, and what to do with a config that exports nothing", async () => {
        const { out } = await run(makeApp(`make("Label", { text: "x" }); fetch("https://example.com/a").catch(() => {})`))
        expect(out).toContain(`fetch("https://example.com/a")`)
        const root = makeApp("")
        fs.writeFileSync(path.join(root, "esbuild.config.mjs"), "export {}")
        const old = await run(root)
        expect(old.out).toContain("onejs-unity check ../app.js.txt")
        expect(old.code).toBe(1)
    })

    it("prints all of it as JSON, and checks a bundle that is already built", async () => {
        const root = makeApp("")
        const bundle = path.join(root, "..", "app.js.txt")
        fs.writeFileSync(bundle, KIT.replace("const make", "var make") + COUNTER)
        const { code, out } = await run(root, "../app.js.txt", "--json")
        const result = JSON.parse(out)
        expect(result).toMatchObject({ exitCode: 0, errors: [], texts: ["Count 0", "Add one", "Other"] })
        expect(result.focusables[0]).toMatchObject({ type: "Button", text: "Add one", focused: false })
        expect(code).toBe(0)
    })

    it("refuses arguments it does not know", async () => {
        const { code, out } = await run(makeApp(COUNTER), "--sise", "1x1")
        expect(code).toBe(1)
        expect(out).toContain("usage: onejs-unity check")
    })
})

/** A font of one glyph, half an em wide, that every letter maps to. */
function halfEmFont(): Buffer {
    const u16 = (...n: number[]) => Buffer.from(n.flatMap((v) => [(v >> 8) & 255, v & 255]))
    const head = Buffer.alloc(54)
    head.writeUInt16BE(1000, 18)
    const hhea = Buffer.alloc(36)
    hhea.writeInt16BE(800, 4)
    hhea.writeInt16BE(-200, 6)
    hhea.writeUInt16BE(1, 34)
    // Format 4, two segments: a to z by a zero idDelta table entry, and the closing one.
    const sub = u16(4, 32, 0, 4, 4, 1, 0, 122, 0xffff, 0, 97, 0xffff, 0, 1, 0, 0)
    const cmap = Buffer.concat([u16(0, 1, 3, 1), u16(0, 12), sub])
    const tables: Record<string, Buffer> = { cmap, head, hhea, hmtx: u16(500, 0) }
    let at = 12 + 16 * 4
    const records: Buffer[] = [], bodies: Buffer[] = []
    for (const [tag, body] of Object.entries(tables)) {
        const r = Buffer.alloc(16)
        r.write(tag, 0, "latin1")
        r.writeUInt32BE(at, 8)
        r.writeUInt32BE(body.length, 12)
        records.push(r)
        bodies.push(body)
        at += body.length
    }
    return Buffer.concat([u16(0, 1, 4, 0, 0, 0), ...records, ...bodies])
}
