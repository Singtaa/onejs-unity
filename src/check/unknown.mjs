/**
 * What the app reaches in C# that this check has no stand-in for. Each use is
 * recorded under its path and answered with a value that does no harm: it can
 * be called, constructed, read further, looped over (nothing in it) and used
 * as a number (0) or a string. The report lists the paths, so what follows
 * from such a value is never taken as checked.
 */
export class Unknowns {
    /** @param {(type: string) => unknown} construct What `new` on an unknown type gives. */
    constructor(construct) {
        this.construct = construct
        this.paths = new Set()
        this.cache = new Map()
    }

    /** Records a path without a value for it. */
    note(path) {
        this.paths.add(path)
    }

    /** The stand-in for a path, recorded when `from` (the path it was read off) was. */
    value(path, from) {
        // CS.Game.Score is worth a line; CS.Game, read on the way there, is not.
        if (from !== undefined) this.paths.delete(from)
        this.paths.add(path)
        if (!this.cache.has(path)) this.cache.set(path, this.#make(path))
        return this.cache.get(path)
    }

    #make(path) {
        return new Proxy(function () {}, {
            get: (target, key) => {
                if (key === Symbol.toPrimitive) return (hint) => hint === "string" ? `[C# ${path}]` : 0
                if (key === Symbol.iterator) return () => [][Symbol.iterator]()
                if (typeof key === "symbol") return undefined
                if (key === "__csHandle" || key === "Length" || key === "Count" || key === "length") return 0
                if (key === "__csType") return path.replace(/^CS\./, "")
                if (key === "__csUnknown") return true
                // Awaiting it must end, and React asks these of anything it is handed.
                if (key === "then" || key === "$$typeof" || key === "prototype") return target[key]
                if (key === "toString") return () => `[C# ${path}]`
                if (key === "valueOf") return () => 0
                if (key === "toJSON") return () => ({ __csTypeRef: path })
                return this.value(`${path}.${key}`, path)
            },
            set: (_, key) => {
                this.paths.delete(path)
                this.paths.add(`${path}.${String(key)}`)
                return true
            },
            apply: () => this.value(`${path}()`, path),
            // Most types an app constructs by name are its own elements, so one
            // can go in the tree with its children.
            construct: () => {
                this.paths.delete(path)
                this.paths.add(`new ${path}`)
                return this.construct(path.replace(/^CS\./, ""))
            },
        })
    }
}
