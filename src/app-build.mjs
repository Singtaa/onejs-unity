/**
 * An app's esbuild config and its own esbuild, loaded the way every
 * `onejs-unity` command needs them.
 */

import path from "node:path"
import { createRequire } from "node:module"
import { pathToFileURL } from "node:url"

/** A mistake in how the command was run: its message is the whole report. */
export class UsageError extends Error {}

/**
 * Changes the working directory to the app's folder: the config, its plugins
 * and oneJSConfig's defaults all read paths relative to the app.
 *
 * @param {string} configArg The config's path, from the directory the command ran in.
 * @returns {Promise<{ root: string, configPath: string, config: import("esbuild").BuildOptions, esbuild: typeof import("esbuild") }>}
 */
export async function loadApp(configArg = "esbuild.config.mjs") {
    const configPath = path.resolve(configArg)
    const root = path.dirname(configPath)
    try {
        process.chdir(root)
    } catch {
        throw new UsageError(`[onejs-unity] No folder ${root}.`)
    }

    let config
    try {
        config = (await import(pathToFileURL(configPath).href)).default
    } catch (e) {
        if (e?.code === "ERR_MODULE_NOT_FOUND" && e.message.includes(configPath)) {
            throw new UsageError(`[onejs-unity] No ${path.basename(configPath)} in ${root}.`)
        }
        throw e
    }
    if (!config || typeof config !== "object") {
        throw new UsageError(`[onejs-unity] ${path.basename(configPath)} has no default export. End it with:\n` +
            `  export default oneJSConfig({ entry: "index.tsx" })`)
    }

    let esbuild
    try {
        const require = createRequire(path.join(root, "package.json"))
        esbuild = await import(pathToFileURL(require.resolve("esbuild")).href)
    } catch {
        throw new UsageError(`[onejs-unity] esbuild is not installed in ${root}. Run: npm install --save-dev esbuild`)
    }
    return { root, configPath, config, esbuild }
}
