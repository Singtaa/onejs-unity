/**
 * The style sheets a player build can compile ahead of time.
 *
 * OneJS names a file in ONEJS_STYLES_MANIFEST when it builds an app for a
 * player, and this build adds a line to it for every sheet it puts in the
 * bundle: {"uss": text}, with the text exactly as the app will hand it to
 * compileStyleSheet(), since that text is what the player finds the sheet by.
 * One that differs only costs its head start: the player compiles it.
 *
 * No other build sets the variable, and then nothing here does anything.
 */

import { getFs } from "../fs-provider.mjs"

const VARIABLE = "ONEJS_STYLES_MANIFEST"

// A Worker, which imports these plugins too, may have no process.
const manifest = () => globalThis.process?.env?.[VARIABLE]

/** Lists a sheet the bundle holds in a template literal, which reads every line ending as \n. */
export function listEmbeddedSheet(uss) {
    list(uss.replace(/\r\n?/g, "\n"))
}

function list(uss) {
    const file = manifest()
    if (file) getFs().appendFileSync(file, JSON.stringify({ uss }) + "\n")
}

/**
 * Lists the plain .uss files an app imports. It only reads them: what they
 * load as stays the config's to say.
 */
export function plainSheetsPlugin() {
    return {
        name: "plain-sheets",
        setup(build) {
            if (!manifest()) return
            build.onLoad({ filter: /\.uss$/, namespace: "file" }, async (args) => {
                // esbuild's text loader changes nothing, line endings and byte order mark included.
                list(await getFs().promises.readFile(args.path, "utf8"))
                return undefined
            })
        },
    }
}
