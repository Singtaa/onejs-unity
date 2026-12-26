import { afterEach, describe, expect, it } from "vitest"
import { spawn, type ChildProcess } from "child_process"
import { createRequire } from "module"
import fs from "fs"
import os from "os"
import path from "path"
import { fileURLToPath } from "url"

/**
 * `onejs-unity watch` as the Unity editor runs it: a child whose stdout and
 * stderr are pipes the editor reads. A domain reload loses the editor's end of
 * those pipes while the watcher keeps running, and a clean rebuild prints
 * nothing, so the first write after it is a build error, into a pipe nobody
 * reads. That write used to end the watcher, and the fix to the error was
 * then never built.
 */

const here = path.dirname(fileURLToPath(import.meta.url))
const cli = path.join(here, "cli.mjs")
const esbuildDir = path.dirname(createRequire(import.meta.url).resolve("esbuild/package.json"))

const tmpDirs: string[] = []
const watchers: { child: ChildProcess, closed: Promise<void> }[] = []

// Windows will not remove a folder a process still has open. esbuild's service
// runs in the app folder and outlives the watcher for a moment, so this waits
// for "close" and not "exit": the service shares the watcher's stderr, which
// closes only once both are gone. A test that destroyed its end of the pipes
// gets no such wait, which is what the retry is for. It has to be the async
// rm: rmSync gives up at once when the folder itself is busy.
afterEach(async () => {
    await Promise.all(watchers.splice(0).map(({ child, closed }) => {
        child.kill()
        return closed
    }))
    while (tmpDirs.length) await fs.promises.rm(tmpDirs.pop()!, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
})

function watch(root: string) {
    const child = spawn(process.execPath, [cli, "watch"], { cwd: root, stdio: ["ignore", "pipe", "pipe"] })
    watchers.push({ child, closed: new Promise((resolve) => child.once("close", () => resolve())) })
    return child
}

function makeApp(): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "onejs-cli-watch-"))
    tmpDirs.push(root)
    fs.mkdirSync(path.join(root, "node_modules"))
    fs.symlinkSync(esbuildDir, path.join(root, "node_modules", "esbuild"), "junction")
    fs.writeFileSync(path.join(root, "package.json"), "{}\n")
    fs.writeFileSync(path.join(root, "esbuild.config.mjs"),
        `export default { entryPoints: ["index.ts"], bundle: true, outfile: "out.js", format: "iife" }\n`)
    fs.writeFileSync(path.join(root, "index.ts"), `console.log("first")\n`)
    return root
}

const until = async (ok: () => boolean, ms: number) => {
    const end = Date.now() + ms
    while (Date.now() < end) {
        if (ok()) return true
        await new Promise((r) => setTimeout(r, 50))
    }
    return ok()
}

const read = (file: string) => fs.existsSync(file) ? fs.readFileSync(file, "utf8") : ""

describe("onejs-unity watch", () => {
    it("keeps watching after its reader goes away, through a build error, and builds the fix", async () => {
        const root = makeApp()
        const child = watch(root)
        const bundle = path.join(root, "out.js")
        // The bundle, not the "Watching for changes" line: that prints when
        // watching starts, which can be before the first build has written.
        expect(await until(() => read(bundle).includes("first"), 10000), "the first build").toBe(true)

        // The reader goes, as the editor's does in a domain reload.
        child.stdout!.destroy()
        child.stderr!.destroy()

        fs.writeFileSync(path.join(root, "index.ts"), `console.log("broken"\n`)
        await new Promise((r) => setTimeout(r, 1500))
        expect(child.exitCode, "the watcher is still running after the error").toBeNull()

        fs.writeFileSync(path.join(root, "index.ts"), `console.log("fixed")\n`)
        expect(await until(() => read(bundle).includes("fixed"), 10000), "the fix was built").toBe(true)
    }, 30000)

    it("still prints a build error, with its file and line, to a reader that is there", async () => {
        const root = makeApp()
        const child = watch(root)
        let err = ""
        child.stderr!.on("data", (d) => { err += d })
        expect(await until(() => read(path.join(root, "out.js")).includes("first"), 10000), "the first build").toBe(true)

        fs.writeFileSync(path.join(root, "index.ts"), `console.log("broken"\n`)
        expect(await until(() => err.includes("index.ts:"), 10000), err).toBe(true)
        expect(err).toContain("[ERROR]")
        expect(child.exitCode).toBeNull()
    }, 30000)
})
