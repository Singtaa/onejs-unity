import { afterEach, describe, expect, it } from "vitest"
import { spawn, spawnSync } from "child_process"
import fs from "fs"
import os from "os"
import path from "path"
import { fileURLToPath } from "url"
import { oneJSConfig } from "./preset.mjs"

/**
 * The preset is the build every new OneJS project runs, so these build real
 * apps with it rather than inspecting the options it returns: an option can be
 * present and still not do what it says, which is how players got React's
 * development build for months with nothing in the config looking wrong.
 */

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
const CLI = path.join(PACKAGE_ROOT, "src/cli.mjs")
const tmpDirs: string[] = []

/**
 * An app laid out the way Initialize Project lays one out: the working
 * directory `~` inside the app folder, the bundle written one level up. Its
 * node_modules links to this package and to the React and esbuild this package
 * already installs, so the app resolves exactly what a real one would.
 */
function makeApp(files: Record<string, string>): { root: string, bundle: string } {
    const app = fs.mkdtempSync(path.join(os.tmpdir(), "onejs-preset-test-"))
    tmpDirs.push(app)
    const root = path.join(app, "~")
    fs.mkdirSync(path.join(root, "node_modules"), { recursive: true })
    for (const name of ["react", "esbuild"]) {
        fs.symlinkSync(path.join(PACKAGE_ROOT, "node_modules", name), path.join(root, "node_modules", name), "junction")
    }
    fs.symlinkSync(PACKAGE_ROOT, path.join(root, "node_modules", "onejs-unity"), "junction")
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "app", type: "module" }))
    for (const [rel, content] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
        fs.writeFileSync(path.join(root, rel), content)
    }
    return { root, bundle: path.join(app, "app.js.txt") }
}

afterEach(async () => {
    // Retried, because Windows refuses to remove a folder a process that just
    // exited (esbuild's service, say) still had open for a moment. The async
    // rm, because rmSync gives up at once when the folder itself is busy.
    while (tmpDirs.length) await fs.promises.rm(tmpDirs.pop()!, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
})

const REACT_APP = `import { useState } from "react"\nexport function useCount() { return useState(0) }\n`
const CONFIG = `import { oneJSConfig } from "onejs-unity/esbuild"\nexport default oneJSConfig({ entry: "index.tsx" })\n`

function cli(root: string, args: string[], env: Record<string, string> = {}) {
    return spawnSync(process.execPath, [CLI, ...args], {
        cwd: root, encoding: "utf8", env: { ...process.env, NODE_ENV: "", ...env },
    })
}

describe("oneJSConfig", () => {
    it("bundles index.tsx into ../app.js.txt as the IIFE JSRunner reads lifecycle exports from", () => {
        const { root } = makeApp({})
        const config = oneJSConfig({ root })
        expect(config.entryPoints).toEqual(["index.tsx"])
        expect(path.resolve(root, config.outfile!)).toBe(path.resolve(root, "../app.js.txt"))
        expect(config.format).toBe("iife")
        expect(config.globalName).toBe("__exports")
        expect(config.absWorkingDir).toBe(root)
    })

    it("runs the project's own plugins after its built-in ones, and merges what it overrides", () => {
        const { root } = makeApp({})
        const mine = { name: "mine", setup() {} }
        const config = oneJSConfig({ root, plugins: [mine], alias: { lodash: "lodash-es" }, loader: { ".glsl": "text" }, minify: true })
        const names = config.plugins!.map((p) => p.name)
        expect(names.indexOf("mine")).toBeGreaterThan(names.indexOf("tailwind-uss"))
        expect(config.alias).toMatchObject({ lodash: "lodash-es" })
        expect(config.alias!.react).toBeTruthy()
        expect(config.loader).toEqual({ ".uss": "text", ".glsl": "text" })
        expect(config.minify).toBe(true)
    })

    it("resolves React and oj from the app, whatever directory the build runs from", () => {
        // ojplay's real exports map, which does not export its package.json.
        const { root } = makeApp({
            "node_modules/ojplay/package.json": JSON.stringify({ name: "ojplay", exports: { ".": "./src/index.ts" } }),
            "node_modules/ojplay/src/index.ts": "export const oj = 1\n",
        })
        const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), "onejs-preset-cwd-"))
        tmpDirs.push(elsewhere)
        const prev = process.cwd()
        process.chdir(elsewhere)
        try {
            const config = oneJSConfig({ root })
            expect(fs.realpathSync(config.alias!.oj)).toBe(fs.realpathSync(path.join(root, "node_modules/ojplay/src/index.ts")))
            expect(fs.realpathSync(config.alias!.react)).toBe(fs.realpathSync(path.join(PACKAGE_ROOT, "node_modules/react")))
        } finally {
            process.chdir(prev)
        }
    })

    it("leaves oj unaliased in an app without ojplay", () => {
        const { root } = makeApp({})
        expect(oneJSConfig({ root }).alias!.oj).toBeUndefined()
    })
})

describe("onejs-unity build", () => {
    it("ships React's production build when NODE_ENV is production, and the development build otherwise", () => {
        const { root, bundle } = makeApp({ "index.tsx": REACT_APP, "esbuild.config.mjs": CONFIG })

        const dev = cli(root, ["build"])
        expect(dev.status, dev.stdout + dev.stderr).toBe(0)
        const devCode = fs.readFileSync(bundle, "utf8")
        expect(devCode).toContain("react.development.js")

        const prod = cli(root, ["build"], { NODE_ENV: "production" })
        expect(prod.status, prod.stdout + prod.stderr).toBe(0)
        const prodCode = fs.readFileSync(bundle, "utf8")
        // A production bundle is minified, so no comment names React's files: the map does.
        expect(prodCode).not.toContain("react.development.js")
        const { sources } = JSON.parse(fs.readFileSync(bundle.replace(/app\.js\.txt$/, "app.js.map.txt"), "utf8"))
        const react = sources.map((file: string) => path.basename(file)).filter((file: string) => file.startsWith("react."))
        expect(react).toEqual(["react.production.js"])
        expect(prodCode.length).toBeLessThan(devCode.length)
    })

    it("minifies a production bundle, unless the config says not to", () => {
        const app = "export function add(first, second) {\n    return first + second\n}\n"
        const { root, bundle } = makeApp({ "index.tsx": app, "esbuild.config.mjs": CONFIG })
        const build = (env: Record<string, string>) => {
            const res = cli(root, ["build"], env)
            expect(res.status, res.stdout + res.stderr).toBe(0)
            return fs.readFileSync(bundle, "utf8")
        }
        expect(build({})).toContain("first + second")
        expect(build({ NODE_ENV: "production" })).not.toContain("first")
        fs.writeFileSync(path.join(root, "esbuild.config.mjs"), CONFIG.replace("{ entry", "{ minify: false, entry"))
        expect(build({ NODE_ENV: "production" })).toContain("first + second")
    })

    it("writes the source map as app.js.map.txt, the name Unity imports as a TextAsset", () => {
        const { root, bundle } = makeApp({ "index.tsx": REACT_APP, "esbuild.config.mjs": CONFIG })
        expect(cli(root, ["build"]).status).toBe(0)
        expect(fs.existsSync(bundle.replace(/app\.js\.txt$/, "app.js.map.txt"))).toBe(true)
        expect(fs.existsSync(`${bundle}.map`)).toBe(false)
    })

    it("leaves every output untouched when a rebuild changes nothing, and rewrites only the one that changed (#9)", () => {
        const SL = "float4 main() {\n    return float4(uv.x, 0, 0, 1);\n}\n"
        const { root, bundle } = makeApp({
            "index.tsx": `import fx from "./fx.sl"\nexport const program = fx\nexport const word = "first"\n`,
            "fx.sl": SL,
            "esbuild.config.mjs": CONFIG,
        })
        const outputs = [bundle, bundle.replace(/app\.js\.txt$/, "app.js.map.txt"), bundle.replace(/app\.js\.txt$/, "app.sl.json")]
        const first = cli(root, ["build"])
        expect(first.status, first.stdout + first.stderr).toBe(0)
        // Each output's time set back an hour, so any write at all shows.
        const past = new Date(Date.now() - 3600 * 1000)
        for (const file of outputs) fs.utimesSync(file, past, past)
        const stamp = () => outputs.map((file) => fs.statSync(file).mtimeMs)
        const before = stamp()

        const again = cli(root, ["build"])
        expect(again.status, again.stdout + again.stderr).toBe(0)
        expect(stamp(), "a rebuild of the same source rewrote an output").toEqual(before)

        fs.writeFileSync(path.join(root, "index.tsx"), `import fx from "./fx.sl"\nexport const program = fx\nexport const word = "second"\n`)
        const changed = cli(root, ["build"])
        expect(changed.status, changed.stdout + changed.stderr).toBe(0)
        expect(fs.readFileSync(bundle, "utf8")).toContain("second")
        const after = stamp()
        expect(after[0], "the bundle changed and was not written").toBeGreaterThan(before[0])
        expect(after[1], "the map changed and was not written").toBeGreaterThan(before[1])
        expect(after[2], "the shader manifest did not change and was written").toBe(before[2])
    })

    it("has the build's files on disk, under their Unity names, when the project's own plugins end", () => {
        const peek = `import fs from "node:fs"\nimport { oneJSConfig } from "onejs-unity/esbuild"\n`
            + `export default oneJSConfig({ entry: "index.tsx", plugins: [{ name: "peek", setup(build) { build.onEnd(() => {\n`
            + `    fs.writeFileSync("peek.txt", fs.readFileSync("../app.js.txt", "utf8") + fs.readFileSync("../app.js.map.txt", "utf8"))\n`
            + `}) } }] })\n`
        const { root, bundle } = makeApp({ "index.tsx": REACT_APP, "esbuild.config.mjs": peek })
        const res = cli(root, ["build"])
        expect(res.status, res.stdout + res.stderr).toBe(0)
        const map = bundle.replace(/app\.js\.txt$/, "app.js.map.txt")
        expect(fs.readFileSync(path.join(root, "peek.txt"), "utf8")).toBe(fs.readFileSync(bundle, "utf8") + fs.readFileSync(map, "utf8"))
    })

    it("builds a config named on the command line from that config's folder", () => {
        const { root, bundle } = makeApp({ "index.tsx": REACT_APP, "esbuild.config.mjs": CONFIG })
        const res = spawnSync(process.execPath, [CLI, "build", path.join(root, "esbuild.config.mjs")], {
            cwd: os.tmpdir(), encoding: "utf8",
        })
        expect(res.status, res.stdout + res.stderr).toBe(0)
        expect(fs.existsSync(bundle)).toBe(true)
    })

    it("exits 1 with esbuild's own error when the app does not compile", () => {
        const { root } = makeApp({ "index.tsx": "export const x = (\n", "esbuild.config.mjs": CONFIG })
        const res = cli(root, ["build"])
        expect(res.status).toBe(1)
        expect(res.stderr).toContain("index.tsx")
    })

    it("says what to export when the config exports nothing", () => {
        const { root } = makeApp({ "index.tsx": REACT_APP, "esbuild.config.mjs": "export const x = 1\n" })
        const res = cli(root, ["build"])
        expect(res.status).toBe(1)
        expect(res.stderr).toContain("export default oneJSConfig(")
    })

    it("rebuilds on a save in watch mode", async () => {
        const { root, bundle } = makeApp({ "index.tsx": "export const word = \"first\"\n", "esbuild.config.mjs": CONFIG })
        const child = spawn(process.execPath, [CLI, "watch"], { cwd: root, env: { ...process.env, NODE_ENV: "" } })
        const until = async (test: () => boolean, ms: number) => {
            for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) {
                if (test()) return true
            }
            return false
        }
        const read = () => fs.existsSync(bundle) ? fs.readFileSync(bundle, "utf8") : ""
        try {
            expect(await until(() => read().includes("first"), 10000)).toBe(true)
            fs.writeFileSync(path.join(root, "index.tsx"), "export const word = \"second\"\n")
            expect(await until(() => read().includes("second"), 10000)).toBe(true)
        } finally {
            // "close" and not "exit": esbuild's service shares the watcher's
            // stderr, so its pipe closes only once both are gone.
            const closed = new Promise((resolve) => child.once("close", resolve))
            child.kill()
            await closed
        }
    }, 30000)
})

describe("the style sheets a player build asks for", () => {
    // Every way a text can change between its file and the app: line endings,
    // a byte order mark, and what a template literal escapes.
    const PLAIN = "\uFEFF.plain {\r\n    color: red;\r\n}\r\n"
    const MODULE = ".card {\r\n    background-image: resource(\"a\\b\");\r\n    /* `${x}` */\r\n}\r\n"
    const APP = `import plain from "./plain.uss"
import styles from "./card.module.uss"
import "onejs:tailwind"
compileStyleSheet(plain, "plain")
export const names = [styles.card, "p-4 w-1/2 hover:bg-red-500"]
`

    function build(env: (root: string) => Record<string, string>) {
        const { root, bundle } = makeApp({ "index.tsx": APP, "plain.uss": PLAIN, "card.module.uss": MODULE, "esbuild.config.mjs": CONFIG })
        const res = cli(root, ["build"], env(root))
        expect(res.status, res.stdout + res.stderr).toBe(0)
        const compiled: string[] = []
        new Function("compileStyleSheet", fs.readFileSync(bundle, "utf8"))((uss: string) => { compiled.push(uss); return true })
        return { root, compiled }
    }

    it("are listed with exactly the text the app hands to compileStyleSheet", () => {
        const { root, compiled } = build((root) => ({ NODE_ENV: "production", ONEJS_STYLES_MANIFEST: path.join(root, "styles.jsonl") }))
        const listed = fs.readFileSync(path.join(root, "styles.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line).uss)
        expect(compiled).toHaveLength(3)
        expect([...listed].sort()).toEqual([...compiled].sort())
    })

    it("are not listed by any other build", () => {
        const { root, compiled } = build(() => ({ ONEJS_STYLES_MANIFEST: "" }))
        expect(compiled).toHaveLength(3)
        expect(fs.readdirSync(root).filter((name) => name.endsWith(".jsonl"))).toEqual([])
    })
})
