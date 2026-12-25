/**
 * Stand-ins for UI Toolkit's elements: the tree, classes, text, inline style,
 * focus and the built-in controls' values. Members here are the ones apps and
 * OneJS's packages use; any other is recorded as unknown.
 */

import { matters, readInline } from "./uss.mjs"

/** A UnityEngine.Rect. */
export class Rect {
    constructor(x = 0, y = 0, width = 0, height = 0) {
        Object.assign(this, { x, y, width, height })
    }
    get xMin() { return this.x }
    get yMin() { return this.y }
    get xMax() { return this.x + this.width }
    get yMax() { return this.y + this.height }
    get center() { return { x: this.x + this.width / 2, y: this.y + this.height / 2 } }
    get position() { return { x: this.x, y: this.y } }
    get size() { return { x: this.width, y: this.height } }
    Contains(p) { return p.x >= this.x && p.x < this.xMax && p.y >= this.y && p.y < this.yMax }
    Overlaps(o) { return o.xMax > this.x && o.x < this.xMax && o.yMax > this.y && o.y < this.yMax }
}

// Asked of any object by React or OneJS's own code, so not a question about C#.
const NOT_CS = new Set(["then", "$$typeof", "toJSON", "nodeType", "__rtHandle", "__handle", "__csPathProxy", "constructor"])

// VisualElement's plain properties, with what Unity starts them at.
const PLAIN = { tooltip: "", viewDataKey: "", userData: null, usageHints: 0, languageDirection: 0,
    delegatesFocus: false, tabIndex: 0, pickingMode: 0, generateVisualContent: null, dataSource: null, disablePlayModeTint: false }

/** Gives an element properties of its own past the handler below, which reports a write to any it lacks. */
function own(el, props) {
    for (const key in props) Object.defineProperty(el, key, { value: props[key], writable: true, enumerable: true, configurable: true })
}

// What a picture element is told; its answers are never read back.
const TELLS = /^(Set|Record|Clear|Mark|Reset|Step|Load|Rebuild|Refresh|Expand|Collapse|add_|remove_)/

/**
 * The element classes of one world (one panel's life). `world` gives them its
 * clock, focus, unknowns and events.
 */
export function makeElements(world) {
    const handler = {
        get(target, key, self) {
            if (typeof key === "symbol" || key in target) return Reflect.get(target, key, self)
            if (/^\d+$/.test(key)) return target._content._kids[key]
            if (target._opaque && TELLS.test(key)) return () => 0
            // AcceptsPasses and its like: the newest OneJS says yes to each.
            if (target._opaque && key.startsWith("Accepts")) return true
            if (NOT_CS.has(key) || key.startsWith("_")) return undefined
            return world.unknowns.value(`${target._type}.${key}`)
        },
        set(target, key, value, self) {
            if (typeof key === "string" && !(key in target) && !key.startsWith("_") && !target._opaque) {
                world.unknowns.note(`${target._type}.${key}`)
            }
            world.changes++
            return Reflect.set(target, key, value, self)
        },
    }

    class VisualElement {
        constructor(type = "VisualElement", classes = [], focusable = false) {
            const self = new Proxy(this, handler)
            this.__csHandle = world.nextHandle++
            this.__csType = `UnityEngine.UIElements.${type}`
            this._type = type
            this._kids = []
            this._up = null
            this._content = self
            this._classes = new Set(classes)
            this._inline = {}
            this._rect = new Rect()
            this._enabled = true
            this._text = ""
            this._opaque = false
            this.name = ""
            this.focusable = focusable
            Object.assign(this, PLAIN)
            this.style = new Proxy(this._inline, {
                get: (inline, key) => inline[key],
                set: (_, key, value) => {
                    self._setStyle(key, value)
                    return true
                },
            })
            world.byHandle.set(this.__csHandle, self)
            return self
        }

        _setStyle(key, value) {
            world.changes++
            if (value === null || value === undefined) {
                delete this._inline[key]
                return
            }
            const plain = readInline(key, value)
            if (plain === undefined) world.note(`style ${key}: ${short(value)}`)
            else this._inline[key] = plain
            if (key === "rotate" && value !== 0) world.note("rotate (positions are given unrotated)")
        }

        // The tree
        get hierarchy() {
            return Object.defineProperties({
                ElementAt: (i) => this._kids[i],
                Children: () => [...this._kids],
                IndexOf: (c) => this._kids.indexOf(c),
                Add: (c) => this._put(this._kids.length, c),
                Insert: (i, c) => this._put(i, c),
                Clear: () => this._empty(),
            }, { childCount: { get: () => this._kids.length }, parent: { get: () => this._up } })
        }
        get contentContainer() { return this._content }
        get parent() {
            // A child of a ScrollView's container answers with the ScrollView, as in Unity.
            let up = this._up
            while (up && up._owner) up = up._owner
            return up
        }
        get childCount() { return this._content._kids.length }
        get panel() { return this._live() ? { visualTree: world.root, focusController: world.focusController, contextType: 1 } : null }
        get focusController() { return this._live() ? world.focusController : null }
        Children() { return [...this._content._kids] }
        ElementAt(i) { return this._content._kids[i] }
        IndexOf(c) { return this._content._kids.indexOf(c) }
        Add(c) { this._content._put(this._content._kids.length, c) }
        Insert(i, c) { this._content._put(i, c) }
        Remove(c) { if (this._content._kids.includes(c)) c.RemoveFromHierarchy() }
        RemoveAt(i) { this._content._kids[i]?.RemoveFromHierarchy() }
        Clear() { this._content._empty() }
        Contains(c) {
            for (let e = c; e; e = e._up) if (e.__csHandle === this.__csHandle) return true
            return false
        }
        BringToFront() { if (this._up) this._up._put(this._up._kids.length, this) }
        SendToBack() { if (this._up) this._up._put(0, this) }
        RemoveFromHierarchy() {
            const self = world.byHandle.get(this.__csHandle)
            if (!this._up) return
            const focused = world.focused
            if (focused && self.Contains(focused)) world.focus(null)
            this._up._kids.splice(this._up._kids.indexOf(self), 1)
            this._up = null
            world.changes++
        }
        _put(index, child) {
            if (!(child instanceof VisualElement)) return
            child.RemoveFromHierarchy()
            this._kids.splice(Math.min(index, this._kids.length), 0, child)
            child._up = world.byHandle.get(this.__csHandle)
            world.changes++
        }
        _empty() { for (const c of [...this._kids]) c.RemoveFromHierarchy() }
        _live() { return this._up ? this._up._live() : this.__csHandle === world.root.__csHandle }
        Q(name, className) { return this._find((e) => (!name || e.name === name) && (!className || e._classes.has(className))) }
        _find(test) {
            for (const k of this._kids) {
                const found = test(k) ? k : k._find(test)
                if (found) return found
            }
            return null
        }

        // Classes
        AddToClassList(c) { this._classes.add(c); world.changes++ }
        RemoveFromClassList(c) { this._classes.delete(c); world.changes++ }
        ToggleInClassList(c) { this.EnableInClassList(c, !this._classes.has(c)) }
        EnableInClassList(c, on) { if (on) this.AddToClassList(c); else this.RemoveFromClassList(c) }
        ClassListContains(c) { return this._classes.has(c) }
        GetClasses() { return [...this._classes] }
        ClearClassList() { this._classes.clear(); world.changes++ }

        // State
        get text() { return this._text }
        set text(v) { this._text = v === null || v === undefined ? "" : String(v); world.changes++ }
        get enabledSelf() { return this._enabled }
        set enabledSelf(on) { this.SetEnabled(on) }
        get enabledInHierarchy() { return this._enabled && (!this._up || this._up.enabledInHierarchy) }
        SetEnabled(on) {
            this._enabled = !!on
            world.changes++
            if (!on && world.focused && this.Contains(world.focused)) world.focus(null)
        }
        get visible() { return this._inline.visibility !== "hidden" }
        set visible(on) { this._setStyle("visibility", on ? "visible" : "hidden") }
        get canGrabFocus() { return this.focusable && this.enabledInHierarchy && this._live() && world.shown(this) }
        Focus() { if (this.canGrabFocus) world.focus(world.byHandle.get(this.__csHandle)) }
        Blur() { if (world.focused?.__csHandle === this.__csHandle) world.focus(null) }
        MarkDirtyRepaint() {}

        // Geometry, as of the last frame's layout
        get worldBound() { return this._rect }
        get worldBoundingBox() { return this._rect }
        get layout() {
            const up = this._up?._rect
            return new Rect(this._rect.x - (up?.x ?? 0), this._rect.y - (up?.y ?? 0), this._rect.width, this._rect.height)
        }
        get localBound() { return this.layout }
        get contentRect() { return new Rect(0, 0, this._rect.width, this._rect.height) }
        get resolvedStyle() {
            const { x, y, width, height } = this.layout
            const own = this._computed ?? {}
            return new Proxy({ left: x, top: y, width, height }, {
                get: (r, key) => {
                    if (typeof key === "symbol" || key in r) return r[key]
                    const v = own[key] ?? this._inline[key]
                    if (matters(key)) return typeof v === "object" && v ? v.v ?? v : v ?? 0
                    if (v === undefined) return world.unknowns.value(`resolvedStyle.${key}`)
                    return v
                },
            })
        }
        WorldToLocal(p) { return "width" in p ? new Rect(p.x - this._rect.x, p.y - this._rect.y, p.width, p.height) : { x: p.x - this._rect.x, y: p.y - this._rect.y } }
        LocalToWorld(p) { return "width" in p ? new Rect(p.x + this._rect.x, p.y + this._rect.y, p.width, p.height) : { x: p.x + this._rect.x, y: p.y + this._rect.y } }
        ContainsPoint(p) { return new Rect(0, 0, this._rect.width, this._rect.height).Contains(p) }

        toString() { return `${this._type}${this.name ? ` ${this.name}` : ""}` }
        GetType() { return { Name: this._type, FullName: this.__csType } }
        GetHashCode() { return this.__csHandle }
    }

    const textual = (type, classes, focusable) => class extends VisualElement {
        constructor(text = "") {
            super(type, classes, focusable)
            this._isText = true
            if (typeof text === "string") this._text = text
        }
    }
    const TextElement = textual("TextElement", ["unity-text-element"])
    const Label = textual("Label", ["unity-text-element", "unity-label"])
    const Button = textual("Button", ["unity-text-element", "unity-button"], true)

    /** BaseField: a label, an input part, and a value that raises `change` when it is written. */
    class Field extends VisualElement {
        constructor(type, classes, value, inputClasses) {
            super(type, ["unity-base-field", ...classes], true)
            this._value = value
            this._label = null
            this._input = new VisualElement("VisualElement", ["unity-base-field__input", ...inputClasses])
            this._put(0, this._input)
        }
        get label() { return this._label?.text ?? "" }
        set label(text) {
            if (!this._label) {
                this._label = new Label()
                this._label._classes.add("unity-base-field__label")
                this._put(0, this._label)
            }
            this._label.text = text
        }
        get labelElement() { return this._label }
        get value() { return this._value }
        set value(v) {
            const previousValue = this._value
            this.SetValueWithoutNotify(v)
            if (previousValue !== this._value) world.dispatch(this, "change", { value: this._value, previousValue })
        }
        SetValueWithoutNotify(v) { this._value = v; world.changes++ }
    }

    class TextField extends Field {
        constructor() {
            super("TextField", ["unity-base-text-field", "unity-text-field"], "", ["unity-base-text-field__input", "unity-text-field__input"])
            own(this, { isReadOnly: false, multiline: false, maxLength: -1, isPasswordField: false, maskChar: "*", isDelayed: false,
                selectAllOnFocus: true, selectAllOnMouseUp: true, hideMobileInput: false, autoCorrection: false, cursorIndex: 0, selectIndex: 0 })
            own(this, { textEdition: { placeholder: "" } })
            this._shown = new TextElement()
            this._input._put(0, this._shown)
        }
        SelectAll() {}
        SelectRange() {}
        SetValueWithoutNotify(v) {
            super.SetValueWithoutNotify(v ?? "")
            this._shown.text = this.isPasswordField ? this.maskChar.repeat(this._value.length) : this._value
        }
    }

    class Toggle extends Field {
        constructor(type = "Toggle", classes = ["unity-toggle"]) {
            super(type, classes, false, ["unity-toggle__input"])
            own(this, { toggleOnLabelClick: true })
            this._input._put(0, new VisualElement("VisualElement", ["unity-toggle__checkmark"]))
        }
        get text() { return this._text }
        set text(v) {
            this._text = String(v ?? "")
            if (!this._caption) {
                this._caption = new Label()
                this._input._put(1, this._caption)
            }
            this._caption.text = this._text
        }
        _click() { this.value = !this.value }
    }
    class RadioButton extends Toggle {
        constructor() { super("RadioButton", ["unity-radio-button"]) }
        _click() {
            const group = this.parent?._isRadioGroup ? this.parent : this._up?._up
            if (group?._isRadioGroup) group.value = group._radios.indexOf(world.byHandle.get(this.__csHandle))
            else this.value = true
        }
    }
    class RadioButtonGroup extends Field {
        constructor() {
            super("RadioButtonGroup", ["unity-radio-button-group"], -1, ["unity-radio-button-group__container"])
            this._isRadioGroup = true
            this._radios = []
            this._choices = []
        }
        get choices() { return this._choices }
        set choices(list) {
            this._choices = Array.from(list ?? [])
            this._input._empty()
            this._radios = this._choices.map((text, i) => {
                const radio = new RadioButton()
                radio.text = text
                radio._value = i === this._value
                this._input._put(i, radio)
                return radio
            })
        }
        SetValueWithoutNotify(v) {
            super.SetValueWithoutNotify(v)
            this._radios.forEach((r, i) => r.SetValueWithoutNotify(i === v))
        }
    }

    class Slider extends Field {
        constructor(type = "Slider") {
            super(type, ["unity-base-slider", "unity-slider"], 0, ["unity-base-slider__input"])
            own(this, { lowValue: 0, highValue: 10, showInputField: false, inverted: false, pageSize: 0, fill: false, direction: 0 })
        }
        SetValueWithoutNotify(v) {
            const [low, high] = [Math.min(this.lowValue, this.highValue), Math.max(this.lowValue, this.highValue)]
            const n = Math.min(high, Math.max(low, Number(v)))
            super.SetValueWithoutNotify(this._type === "SliderInt" ? Math.round(n) : n)
        }
    }

    class ScrollView extends VisualElement {
        constructor(type = "ScrollView", classes = [], focusable = false) {
            super(type, ["unity-scroll-view", ...classes], focusable)
            own(this, { horizontalScrollerVisibility: 0, verticalScrollerVisibility: 0, elasticity: 0.1, elasticAnimationIntervalMs: 16,
                scrollDecelerationRate: 0.135, mouseWheelScrollSize: 18, horizontalPageSize: -1, verticalPageSize: -1, touchScrollBehavior: 1, nestedInteractionKind: 0 })
            this._offset = { x: 0, y: 0 }
            own(this, { contentViewport: new VisualElement("VisualElement", ["unity-scroll-view__content-viewport"]) })
            const content = new VisualElement("VisualElement", ["unity-scroll-view__content-container"])
            this._put(0, this.contentViewport)
            this.contentViewport._put(0, content)
            this.contentViewport._owner = content._owner = world.byHandle.get(this.__csHandle)
            this._content = content
            this.mode = 0
            for (const side of ["vertical", "horizontal"]) {
                own(this, { [`${side}Scroller`]: { value: 0, lowValue: 0, highValue: 0, slider: {}, style: {} } })
            }
        }
        // 0 vertical, 1 horizontal, 2 both
        get mode() { return this._mode }
        set mode(m) {
            this._mode = m
            this._content.EnableInClassList("unity-scroll-view__content-container--horizontal", m !== 0)
        }
        get scrollOffset() { return this._offset }
        set scrollOffset(p) {
            const view = this.contentViewport._rect, content = this._content._rect
            const clamp = (v, max) => Math.min(Math.max(0, v), Math.max(0, max))
            this._offset = { x: clamp(p.x, content.width - view.width), y: clamp(p.y, content.height - view.height) }
            world.changes++
        }
        ScrollTo(child) {
            const view = this.contentViewport._rect, r = child._rect
            const by = (from, to, low, high) => from < low ? from - low : to > high ? to - high : 0
            this.scrollOffset = {
                x: this._offset.x + by(r.x, r.xMax, view.x, view.xMax),
                y: this._offset.y + by(r.y, r.yMax, view.y, view.yMax),
            }
        }
    }

    /** Makes its rows at the end of the frame, at most 50: this check has no virtualization. */
    class ListView extends ScrollView {
        constructor() {
            super("ListView", ["unity-list-view"], true)
            own(this, { unbindItem: null, destroyItem: null, fixedItemHeight: 22, virtualizationMethod: 0, selectionType: 1,
                reorderable: false, reorderMode: 0, showFoldoutHeader: false, headerTitle: "", showAddRemoveFooter: false, showBorder: false,
                showAlternatingRowBackgrounds: 0, _items: null, _make: null, _bind: null, _picked: [], _onPick: [] })
        }
        get itemsSource() { return this._items }
        set itemsSource(v) { this._items = v; this.Rebuild() }
        get makeItem() { return this._make }
        set makeItem(v) { this._make = v; this.Rebuild() }
        get bindItem() { return this._bind }
        set bindItem(v) { this._bind = v; this.Rebuild() }
        Rebuild() { world.atFrameEnd.add(world.byHandle.get(this.__csHandle)) }
        RefreshItems() { this.Rebuild() }
        RefreshItem() { this.Rebuild() }
        ScrollToItem() {}
        get selectedIndices() { return this._picked }
        set selectedIndices(v) { this._pick([...v]) }
        get selectedIndex() { return this._picked[0] ?? -1 }
        set selectedIndex(i) { this._pick(i < 0 ? [] : [i]) }
        SetSelection(v) { this._pick(typeof v === "number" ? [v] : [...v]) }
        ClearSelection() { this._pick([]) }
        _pick(indices) {
            this._picked = indices
            for (const f of this._onPick) f(indices)
        }
        add_selectedIndicesChanged(f) { this._onPick.push(f) }
        remove_selectedIndicesChanged(f) { this._onPick = this._onPick.filter((g) => g !== f) }
        add_itemsChosen() {}
        _endOfFrame() {
            const items = this._items, n = items ? items.length ?? items.Count ?? 0 : 0
            if (n > 50) world.note(`${n - 50} more rows of a ListView (the first 50 are made)`)
            this._content._empty()
            for (let i = 0; i < Math.min(n, 50); i++) {
                const row = this._make ? this._make() : new Label()
                this._content._put(i, row)
                row._setStyle?.("height", this.fixedItemHeight)
                if (this._bind) this._bind(row, i)
                else row.text = items[i]
            }
        }
    }

    class Image extends VisualElement {
        constructor() {
            super("Image", ["unity-image"])
            own(this, { image: null, sprite: null, vectorImage: null, scaleMode: 2, tintColor: null, sourceRect: null, uv: null })
        }
    }

    /** An element whose own members do not matter here: they are kept, and none is reported. */
    const opaque = (type, props = {}) => class extends VisualElement {
        constructor() {
            super(type)
            own(this, props)
            this._opaque = true
            world.note(`${type}'s picture or rows`)
        }
    }

    const plain = (type, ...args) => class extends VisualElement {
        constructor() { super(type, ...args) }
    }

    return {
        VisualElement: plain("VisualElement"), TextElement, Label, Button, TextField, Toggle, Slider, ScrollView, ListView, Image,
        RadioButton, RadioButtonGroup, SliderInt: class extends Slider { constructor() { super("SliderInt") } },
        TreeView: opaque("TreeView"), FrostedGlassElement: opaque("FrostedGlassElement"),
        ShaderEffectElement: opaque("ShaderEffectElement", { Pixelated: false, PixelRatio: 1, WantsWebSource: false }),
    }
}

function short(value) {
    try {
        const text = typeof value === "object" ? JSON.stringify(value) : String(value)
        return text.length > 60 ? `${text.slice(0, 57)}...` : text
    } catch {
        return typeof value
    }
}
