/**
 * `onejs-unity check`: builds the app, mounts it against stand-ins for Unity
 * and prints what an agent, or a person, without Unity at hand needs to know.
 */

import fs from "node:fs"
import path from "node:path"
import { parseArgs } from "node:util"
import { pathToFileURL } from "node:url"
import { loadApp, UsageError } from "../app-build.mjs"
import { App } from "./app.mjs"
import { describe, faults, outline, visible } from "./screen.mjs"

const USAGE = `usage: onejs-unity check [config or built bundle] [--script file.mjs] [--size 1920x1080] [--json]`

/** Exit codes: the app is fine, it failed, or there was nothing to look at. */
const FINE = 0, FAILED = 1, NOTHING = 3

/** @param {string[]} argv @returns {Promise<number>} The exit code. */
export async function runCheck(argv) {
    const started = Date.now()
    let options
    try {
        options = parseArgs({ args: argv, allowPositionals: true, options: { script: { type: "string" }, size: { type: "string", default: "1920x1080" }, json: { type: "boolean", default: false } } })
    } catch (e) {
        throw new UsageError(`${e.message}\n${USAGE}`)
    }
    const { values, positionals: [target = "esbuild.config.mjs", ...extra] } = options
    const sized = /^(\d+)x(\d+)$/.exec(values.size)
    if (extra.length || !sized) throw new UsageError(USAGE)
    const size = { width: Number(sized[1]), height: Number(sized[2]) }

    // Read before the build changes the working directory.
    const scriptPath = values.script && path.resolve(values.script)
    const script = scriptPath ? await import(pathToFileURL(scriptPath).href) : null
    if (script && typeof script.default !== "function") {
        throw new UsageError(`[onejs-unity] ${values.script} has no default export. End it with:\n  export default async (app) => { ... }`)
    }

    const built = /\.txt$/.test(target) ? readBundle(path.resolve(target)) : await build(target)
    if (!built) return FAILED

    const log = []
    const app = new App({ ...built, size, storage: new Map(), log, cs: script?.cs, globals: script?.globals })
    const lost = (e) => app.world.fail("Unhandled promise rejection: ", e)
    process.on("unhandledRejection", lost)
    try {
        await app.mount()
        if (script) {
            try {
                await script.default(app)
            } catch (e) {
                app.failures.push(`the script stopped: ${e?.message ?? e}`)
            }
        }
        await app.world.settle()
    } finally {
        process.off("unhandledRejection", lost)
    }

    const result = sum(app, size, Date.now() - started)
    // Written whole before the exit: a pipe takes a long report in pieces.
    await new Promise((resolve) => process.stdout.write(`${values.json ? JSON.stringify(result, null, 2) : print(result)}\n`, resolve))
    return result.exitCode
}

/** The bundle and its source map, built in memory with the app's own config. Null when it does not build. */
async function build(target) {
    const { root, config, esbuild } = await loadApp(target).catch((e) => {
        // A config from before oneJSConfig runs its build when imported and exports nothing.
        if (e instanceof UsageError && e.message.includes("no default export")) e.message += "\nOr check the bundle it builds: onejs-unity check ../app.js.txt"
        throw e
    })
    // A plugin's onEnd is where it writes the build's files, and this build has none to write.
    const quiet = (plugin) => ({
        ...plugin,
        setup: (hooks) => plugin.setup(new Proxy(hooks, { get: (h, key) => key === "onEnd" ? () => {} : h[key] })),
    })
    const say = console.log
    // Plugins print their progress, which is no part of the report.
    console.log = () => {}
    try {
        const { outputFiles } = await esbuild.build({ ...config, write: false, sourcemap: "external", plugins: (config.plugins ?? []).map(quiet) })
        const file = (end) => outputFiles.find((f) => f.path.endsWith(end))?.text
        const map = file(".map")
        return { dir: root, map, code: outputFiles.find((f) => !/\.(map|css)$/.test(f.path)).text }
    } catch (e) {
        if (!e?.errors) throw e
        if (!e.errors.some((m) => m.location) || config.logLevel === "silent") console.error(e.message)
        return null
    } finally {
        console.log = say
    }
}

function readBundle(file) {
    if (!fs.existsSync(file)) throw new UsageError(`[onejs-unity] No bundle at ${file}.`)
    const map = file.replace(/\.txt$/, ".map.txt")
    // The app's folder is the one named ~ beside its bundle.
    const app = path.join(path.dirname(file), "~")
    return { code: fs.readFileSync(file, "utf8"), map: fs.existsSync(map) ? fs.readFileSync(map, "utf8") : undefined, dir: fs.existsSync(app) ? app : path.dirname(file) }
}

function sum(app, size, ms) {
    const { world } = app
    const elements = world.all()
    const errors = app.errors
    // A box with nothing in it draws nothing this check could speak about.
    const mounted = elements.length > 0
    const failed = errors.length > 0 || app.failures.length > 0
    return {
        exitCode: failed ? FAILED : mounted ? FINE : NOTHING,
        size, ms, frames: world.frames, restless: app.restless, elements: elements.length,
        errors,
        warnings: app.log.filter((l) => l.level === "warning").map((l) => l.text),
        expectations: app.expectations,
        failures: app.failures,
        faults: faults(world),
        unknown: [...world.unknowns.paths].sort(),
        notApplied: [...world.notes],
        focused: world.focused ? describe(world, world.focused) : null,
        focusables: world.focusables().map((el) => describe(world, el)),
        texts: elements.filter((el) => el._isText && el._text && visible(world, el)).map((el) => el._text),
        screen: outline(world),
        log: app.log.filter((l) => l.level === "log").map((l) => l.text),
    }
}

function print(r) {
    const out = []
    const list = (title, items, max, each = (s) => s) => {
        const counts = new Map()
        for (const item of items.map(each)) counts.set(item, (counts.get(item) ?? 0) + 1)
        if (counts.size === 0) return
        out.push(`${title} (${items.length}):`)
        for (const [item, n] of [...counts].slice(0, max)) out.push(`  ${item}${n > 1 ? `  (${n} times)` : ""}`)
        if (counts.size > max) out.push(`  and ${counts.size - max} more (--json lists all)`)
    }
    const verdict = r.exitCode === FINE ? "OK" : r.exitCode === NOTHING ? "NOTHING MOUNTED: the app put no element on __root" : "FAILED"
    out.push(`${verdict}  ${r.elements} elements at ${r.size.width}x${r.size.height}, ${r.frames} frames, ${(r.ms / 1000).toFixed(1)} s` +
        (r.expectations ? `, ${r.expectations - Math.min(r.expectations, r.failures.length)} of ${r.expectations} expectations held` : ""))
    list("errors", r.errors, 10, head)
    list("expectations that failed", r.failures, 30)
    list("warnings", r.warnings, 8, head)
    list("layout", r.faults, 15, (f) => `${f.kind}: ${f.what} ${f.where}`)
    if (r.restless) out.push("still changing after 120 frames (an animation, or a loop of updates)")
    if (r.unknown.length) out.push(`not known here (${r.unknown.length}), so not checked: ${some(r.unknown, 20)}`)
    if (r.notApplied.length) list("read and not applied", r.notApplied, 10)
    out.push("not judged: looks (colors, pictures, transitions), and Unity's own text and layout, which this only comes near")
    if (r.screen.length) {
        out.push("screen:")
        for (const line of r.screen.slice(0, 60)) out.push(`  ${line}`)
        if (r.screen.length > 60) out.push(`  and ${r.screen.length - 60} more lines (--json has all)`)
    }
    return out.join("\n")
}

const some = (items, max) => items.slice(0, max).join(", ") + (items.length > max ? `, and ${items.length - max} more` : "")

/** A message and the first places in its stack. */
function head(text) {
    const lines = text.split("\n").map((l) => l.trimEnd()).filter(Boolean)
    const words = lines.filter((l) => !/^\s+at /.test(l)).slice(0, 3)
    const places = lines.filter((l) => /^\s+at /.test(l) && !/node_modules|node:|src\/check\//.test(l)).slice(0, 3)
    return [...words, ...places.map((l) => `  ${l.trim()}`)].join("\n  ")
}
