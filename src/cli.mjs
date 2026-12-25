#!/usr/bin/env node
/**
 * Builds a OneJS app from its esbuild.config.mjs, or checks it without Unity.
 *
 *   onejs-unity build            one build
 *   onejs-unity watch            rebuild on every save
 *   onejs-unity build <config>   a config somewhere else; the build runs from its folder
 *   onejs-unity check            mount the app outside Unity and report on it (src/check/)
 *
 * The config's default export is esbuild options, normally oneJSConfig(...).
 * esbuild comes from the app, never from this package, so the app's own
 * esbuild version decides how its code is bundled.
 */

import { loadApp, UsageError } from "./app-build.mjs"

const USAGE = "usage: onejs-unity build [config] | onejs-unity watch [config] | onejs-unity check [config]"

async function main() {
    const [command, ...rest] = process.argv.slice(2)
    if (command === "check") {
        const { runCheck } = await import("./check/index.mjs")
        process.exitCode = await runCheck(rest)
        return
    }
    const [configArg] = rest
    if (command !== "build" && command !== "watch") return fail(USAGE)

    const { config, esbuild } = await loadApp(configArg)

    if (command === "watch") {
        keepWritingWithoutAReader()
        const ctx = await esbuild.context(reportThroughNode(config, esbuild))
        await ctx.watch()
        console.log("Watching for changes...")
        return
    }

    try {
        await esbuild.build(config)
    } catch (e) {
        // esbuild prints every error that has a file and line. One without,
        // an invalid option say, it only throws.
        if (!e?.errors?.some((m) => m.location)) console.error(e?.message ?? e)
        process.exit(1)
    }
    console.log("Build complete!")
}

/**
 * The Unity editor reads a watcher's stdout and stderr through pipes, and a
 * domain reload loses its end of them while the watcher runs on. A write into
 * a pipe nobody reads fails with EPIPE: on Node's own streams that is an
 * error event, ignored here, so the watcher keeps building with no one
 * listening.
 */
function keepWritingWithoutAReader() {
    for (const stream of [process.stdout, process.stderr]) {
        stream.on("error", (e) => { if (e?.code !== "EPIPE") throw e })
    }
}

/**
 * esbuild's service writes its messages to the stderr it inherits, and it ends
 * on the first one that has no reader, which ends the watch. So in watch mode
 * esbuild logs nothing itself, and its errors and warnings are printed here,
 * through Node's guarded stderr, with the text esbuild would have printed.
 */
function reportThroughNode(config, esbuild) {
    const color = config.color ?? !!process.stderr.isTTY
    // What the config's own logLevel would have printed: esbuild's default is warnings and errors.
    const level = config.logLevel ?? "warning"
    const kinds = level === "silent" ? [] : level === "error" ? ["error"] : ["warning", "error"]
    const report = {
        name: "onejs-unity-report",
        setup(build) {
            build.onEnd(async (result) => {
                for (const [kind, messages] of [["warning", result.warnings], ["error", result.errors]]) {
                    if (!messages.length || !kinds.includes(kind)) continue
                    const text = await esbuild.formatMessages(messages, { kind, color })
                    process.stderr.write(text.join(""))
                }
            })
        },
    }
    return { ...config, logLevel: "silent", plugins: [...(config.plugins ?? []), report] }
}

function fail(message) {
    console.error(message)
    process.exit(1)
}

try {
    await main()
} catch (e) {
    if (!(e instanceof UsageError)) throw e
    fail(e.message)
}
