/**
 * The `CS` an app sees: stand-ins for the Unity and OneJS types its packages
 * use, and a recorded unknown for every other name.
 */

import fs from "node:fs"
import path from "node:path"
import { Rect } from "./elements.mjs"

class Vector {
    constructor(x = 0, y = 0, z = 0, w = 0) { Object.assign(this, { x, y, z, w }) }
}
class Color {
    constructor(r = 0, g = 0, b = 0, a = 1) { Object.assign(this, { r, g, b, a }) }
}

const list = (...names) => Object.fromEntries(names.map((name, i) => [name, i]))

/** Marks a type whose every member is known, so a missing one reads undefined, as in OneJS. */
const CLOSED = Symbol("closed")

/**
 * @param world The panel this is the CS of.
 * @param {object} extra The app's own C#, as a check script gives it: `{ GameManager: { Score: 3 } }`.
 */
export function makeCS(world, extra) {
    const { elements, byHandle, input } = world
    const handled = (o) => Object.assign(o, { __csHandle: world.nextHandle++ })
    const el = (handle) => byHandle.get(handle)

    // The app folder's files, by the path a player or the editor would read them at.
    const real = (p) => {
        const file = String(p)
        const asset = /^StreamingAssets\/onejs\/assets\/(.*)$/.exec(file)
        return asset ? path.join(world.dir, "assets", asset[1]) : path.resolve(world.dir, file)
    }
    const exists = (p, kind) => {
        const s = fs.statSync(real(p), { throwIfNoEntry: false })
        return !!s && (kind === "dir" ? s.isDirectory() : s.isFile())
    }

    class Texture2D {
        constructor(width = 2, height = 2) { handled(Object.assign(this, { width, height, filterMode: 1, wrapMode: 0, name: "", anisoLevel: 1 })) }
        LoadImage(bytes) {
            const size = imageSize(bytes)
            if (size) Object.assign(this, size)
            return true
        }
        Apply() {}
        SetPixels32() {}
        SetPixels() {}
        SetPixel() {}
        LoadRawTextureData() {}
        GetType() { return { Name: "Texture2D" } }
    }
    class Font {
        constructor(file) {
            if (file !== undefined && !exists(file, "file")) throw new Error(`No font file at ${file}`)
            handled(Object.assign(this, { file: file === undefined ? null : real(file), name: "" }))
        }
    }

    const prefs = {
        HasKey: (k) => world.storage.has(k),
        GetString: (k, d = "") => String(world.storage.get(k) ?? d),
        GetInt: (k, d = 0) => Number(world.storage.get(k) ?? d),
        GetFloat: (k, d = 0) => Number(world.storage.get(k) ?? d),
        SetString: (k, v) => { world.storage.set(k, String(v)) },
        SetInt: (k, v) => { world.storage.set(k, String(v)) },
        SetFloat: (k, v) => { world.storage.set(k, String(v)) },
        DeleteKey: (k) => { world.storage.delete(k) },
        DeleteAll: () => { world.storage.clear() },
        Save() {},
    }
    const log = (level) => (...args) => world.console[level](...args)
    const { FrostedGlassElement, ShaderEffectElement, ...uiElements } = elements

    const tree = {
        System: {
            IO: {
                Path: {
                    Combine: (...parts) => parts.reduce((a, b) => /^([A-Za-z]:|\/)/.test(b) ? b : `${a.replace(/\/$/, "")}/${b}`),
                    IsPathRooted: (p) => /^([A-Za-z]:|\/)/.test(p),
                    GetDirectoryName: path.dirname,
                    GetFileName: (p) => path.basename(p),
                    GetExtension: (p) => path.extname(p),
                    GetFileNameWithoutExtension: (p) => path.basename(p, path.extname(p)),
                },
                File: {
                    Exists: (p) => exists(p, "file"),
                    ReadAllBytes: (p) => fs.readFileSync(real(p)),
                    ReadAllText: (p) => fs.readFileSync(real(p), "utf8"),
                },
                Directory: { Exists: (p) => exists(p, "dir"), GetDirectories: (p) => arrayOf(fs.readdirSync(real(p), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => `${p}/${d.name}`)) },
            },
        },
        UnityEngine: {
            Application: { isEditor: true, isPlaying: true, isFocused: true, isMobilePlatform: false, dataPath: "Assets", streamingAssetsPath: "StreamingAssets",
                persistentDataPath: "PersistentData", temporaryCachePath: "TemporaryCache", version: "1.0", productName: "check", targetFrameRate: -1, platform: 0,
                Quit() { world.note("Application.Quit() (called; nothing closes here)") }, OpenURL() {} },
            Screen: { width: world.size.width, height: world.size.height, fullScreen: true, dpi: 96, SetResolution() {} },
            Time: { get time() { return world.time / 1000 }, get unscaledTime() { return world.time / 1000 }, get realtimeSinceStartup() { return world.time / 1000 },
                get frameCount() { return world.frames }, deltaTime: 1 / 60, unscaledDeltaTime: 1 / 60, timeScale: 1 },
            QualitySettings: { vSyncCount: 0 },
            AudioListener: { volume: 1, pause: false },
            Cursor: { visible: true, lockState: 0 },
            CursorLockMode: list("None", "Locked", "Confined"),
            PlayerPrefs: prefs,
            Debug: { Log: log("log"), LogWarning: log("warn"), LogError: log("error") },
            Color, Rect, Texture2D, Font,
            Vector2: Vector, Vector3: Vector, Vector4: Vector,
            Object: { Destroy() {}, DestroyImmediate() {} },
            ImageConversion: {},
            FilterMode: list("Point", "Bilinear", "Trilinear"),
            TextureWrapMode: list("Repeat", "Clamp", "Mirror", "MirrorOnce"),
            ScaleMode: list("StretchToFill", "ScaleAndCrop", "ScaleToFit"),
            FontStyle: list("Normal", "Bold", "Italic", "BoldAndItalic"),
            TextCore: { Text: { FontAsset: { CreateFontAsset: (font) => handled({ file: font?.file ?? null, name: "" }) } } },
            UIElements: {
                ...uiElements,
                LengthUnit: list("Pixel", "Percent"),
                StyleKeyword: list("Undefined", "Null", "Auto", "None", "Initial"),
                PickingMode: list("Position", "Ignore"),
                DisplayStyle: list("Flex", "None"),
                Visibility: list("Visible", "Hidden"),
                Position: list("Relative", "Absolute"),
                Overflow: list("Visible", "Hidden"),
                FlexDirection: list("Column", "ColumnReverse", "Row", "RowReverse"),
                Wrap: list("NoWrap", "Wrap", "WrapReverse"),
                Align: list("Auto", "FlexStart", "Center", "FlexEnd", "Stretch"),
                Justify: list("FlexStart", "Center", "FlexEnd", "SpaceBetween", "SpaceAround", "SpaceEvenly"),
                WhiteSpace: list("Normal", "NoWrap", "Pre", "PreWrap"),
                SliderDirection: list("Horizontal", "Vertical"),
                ScrollViewMode: list("Vertical", "Horizontal", "VerticalAndHorizontal"),
                ScrollerVisibility: list("Auto", "AlwaysVisible", "Hidden"),
                "ScrollView+TouchScrollBehavior": list("Unrestricted", "Elastic", "Clamped"),
                "ScrollView+NestedInteractionKind": list("Default", "StopScrolling", "ForwardScrolling"),
                SelectionType: list("None", "Single", "Multiple"),
                ListViewReorderMode: list("Simple", "Animated"),
                AlternatingRowBackground: list("None", "ContentOnly", "All"),
                CollectionVirtualizationMethod: list("FixedHeight", "DynamicHeight"),
                Length: class { constructor(value = 0, unit = 0) { Object.assign(this, { value, unit }) } },
                Angle: { Degrees: (v) => v, Radians: (v) => v * 180 / Math.PI, Turns: (v) => v * 360, Gradians: (v) => v * 0.9 },
                Translate: Vector, TransformOrigin: Vector,
                Scale: class { constructor(v) { Object.assign(this, { x: v?.x, y: v?.y }) } },
                Rotate: class { constructor(angle) { this.angle = angle } },
                StyleTranslate: class { constructor(v) { return v } },
                StyleScale: class { constructor(v) { return v } },
                StyleRotate: class { constructor(v) { return v } },
                StyleTransformOrigin: class { constructor(v) { return v } },
                FontDefinition: { FromSDFFont: (f) => f, FromFont: (f) => f },
                PointerCaptureHelper: {
                    CapturePointer: (e, id) => world.capture(e, id),
                    ReleasePointer: (e, id) => world.release(e, id),
                    HasPointerCapture: (e, id) => world.captured.get(id) === e.__csHandle,
                },
            },
        },
        OneJS: {
            StyleBridge: {
                [CLOSED]: true,
                ClearsNull: true, UpdatesClasses: true, TakesPlainTransforms: true,
                ApplyStyles: (e, styles) => { for (const key in styles) el(e.__csHandle)?._setStyle(key, styles[key]) },
                AddClassesBatch: (e, classes) => { for (const c of classes) e.AddToClassList(c) },
                UpdateClasses: (e, removed, added) => {
                    for (const c of removed) e.RemoveFromClassList(c)
                    for (const c of added) e.AddToClassList(c)
                },
            },
            NodeBridge: {
                Add: (parent, child) => el(parent)?.Add(el(child)),
                Insert: (parent, index, child) => el(parent)?.Insert(index, el(child)),
                RemoveFromHierarchy: (child) => el(child)?.RemoveFromHierarchy(),
            },
            TreeViewBridge: { SetRootItems() {}, GetSelectedIds: () => [], GetSelectedIndices: (view) => view.selectedIndices ?? [] },
            GPU: {
                FrostedGlassElement,
                GPUBridge: {
                    SetElementBackgroundImage: (e, handle) => e._setStyle("backgroundImage", handle),
                    SetElementBackgroundFromObject: (e, image) => e._setStyle("backgroundImage", image),
                    ClearElementBackgroundImage: (e) => e._setStyle("backgroundImage", null),
                },
            },
            ShaderFX: { ShaderEffectElement },
            SVGUtils: { LoadFromString: () => handled({ width: 0, height: 0, GetType: () => ({ Name: "VectorImage" }) }) },
            PainterBridge: { Execute() {} },
            FileSystem: { FileExists: (p) => exists(p, "file"), DirectoryExists: (p) => exists(p, "dir") },
            Input: { InputBridge: input.bridge },
        },
    }

    const merge = (into, from) => {
        for (const key in from) {
            if (isSpace(from[key]) && isSpace(into[key])) merge(into[key], from[key])
            else into[key] = from[key]
        }
    }
    merge(tree, extra ?? {})
    return wrap(tree, "CS", world.unknowns)
}

const isSpace = (v) => typeof v === "object" && v !== null && !Array.isArray(v)

/** A C# array: Length and an indexer. */
const arrayOf = (items) => Object.assign([...items], { Length: items.length })

/** Names that are namespaces or types read through a proxy, so a name they lack is recorded. */
function wrap(node, at, unknowns) {
    const wrapped = new Map()
    return new Proxy(node, {
        get(target, key) {
            const value = target[key]
            if (typeof key === "symbol" || key === "toJSON") return value
            if (key in target) {
                // A namespace, a type with only static members, or an enum. A
                // class and a plain value are handed over as they are.
                if (!isSpace(value) || !/^[A-Z]/.test(key) || value.constructor !== Object) return value
                if (!wrapped.has(key)) wrapped.set(key, wrap(value, `${at}.${key}`, unknowns))
                return wrapped.get(key)
            }
            if (target[CLOSED]) {
                unknowns.note(`${at}.${key}`)
                return undefined
            }
            return unknowns.value(`${at}.${key}`)
        },
        set(target, key, value) {
            if (!(key in target)) unknowns.note(`${at}.${String(key)}`)
            target[key] = value
            return true
        },
    })
}

/** A PNG's or JPEG's size, read from its header. */
function imageSize(b) {
    if (!b || b.length < 24) return null
    if (b[0] === 0x89 && b[1] === 0x50) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) }
    if (b[0] === 0xff && b[1] === 0xd8) {
        for (let at = 2; at + 9 < b.length; at += 2 + b.readUInt16BE(at + 2)) {
            const kind = b[at + 1]
            if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) {
                return { width: b.readUInt16BE(at + 7), height: b.readUInt16BE(at + 5) }
            }
        }
    }
    return null
}
