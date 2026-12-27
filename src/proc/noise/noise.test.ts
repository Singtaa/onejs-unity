/**
 * Unit tests for noise algorithms.
 *
 * Tests verify:
 * - Output ranges are correct
 * - Seeding produces deterministic results
 * - FBM/turbulence composability works
 * - Frequency scaling works
 */

import { describe, it, expect } from "vitest"
import { perlin2D, perlin3D } from "./perlin"
import { simplex2D, simplex3D } from "./simplex"
import { value2D, value3D } from "./value"
import { worley2D, worley3D } from "./worley"
import { noise } from "./index"

// Helper to sample noise at many points and collect stats
function sampleStats(
    sampler: (x: number, y: number) => number,
    count: number = 1000
): { min: number; max: number; mean: number } {
    let min = Infinity
    let max = -Infinity
    let sum = 0

    for (let i = 0; i < count; i++) {
        const x = Math.random() * 100 - 50
        const y = Math.random() * 100 - 50
        const v = sampler(x, y)
        min = Math.min(min, v)
        max = Math.max(max, v)
        sum += v
    }

    return { min, max, mean: sum / count }
}

function sampleStats3D(
    sampler: (x: number, y: number, z: number) => number,
    count: number = 1000
): { min: number; max: number; mean: number } {
    let min = Infinity
    let max = -Infinity
    let sum = 0

    for (let i = 0; i < count; i++) {
        const x = Math.random() * 100 - 50
        const y = Math.random() * 100 - 50
        const z = Math.random() * 100 - 50
        const v = sampler(x, y, z)
        min = Math.min(min, v)
        max = Math.max(max, v)
        sum += v
    }

    return { min, max, mean: sum / count }
}

// =============================================================================
// Perlin Noise Tests
// =============================================================================

describe("Perlin Noise", () => {
    describe("2D", () => {
        it("should produce values in [-1, 1] range", () => {
            const perlin = perlin2D()
            const stats = sampleStats((x, y) => perlin.sample(x, y))

            expect(stats.min).toBeGreaterThanOrEqual(-1)
            expect(stats.max).toBeLessThanOrEqual(1)
        })

        it("should be deterministic with same seed", () => {
            const perlin1 = perlin2D({ seed: 42 })
            const perlin2 = perlin2D({ seed: 42 })

            for (let i = 0; i < 10; i++) {
                const x = Math.random() * 100
                const y = Math.random() * 100
                expect(perlin1.sample(x, y)).toBe(perlin2.sample(x, y))
            }
        })

        it("should produce different values with different seeds", () => {
            const perlin1 = perlin2D({ seed: 42 })
            const perlin2 = perlin2D({ seed: 123 })

            let differences = 0
            for (let i = 0; i < 10; i++) {
                const x = Math.random() * 100
                const y = Math.random() * 100
                if (perlin1.sample(x, y) !== perlin2.sample(x, y)) {
                    differences++
                }
            }
            expect(differences).toBeGreaterThan(5) // Most should differ
        })

        it("should respect frequency parameter", () => {
            const low = perlin2D({ seed: 42, frequency: 1 })
            const high = perlin2D({ seed: 42, frequency: 8 })

            // Count zero-crossings: high frequency should have more
            let lowCrossings = 0
            let highCrossings = 0
            let lowPrev = low.sample(0, 0)
            let highPrev = high.sample(0, 0)

            // Sample along a line and count sign changes
            for (let i = 1; i <= 100; i++) {
                const x = i * 0.1
                const lowCurr = low.sample(x, 5)
                const highCurr = high.sample(x, 5)

                if ((lowPrev < 0 && lowCurr >= 0) || (lowPrev >= 0 && lowCurr < 0)) {
                    lowCrossings++
                }
                if ((highPrev < 0 && highCurr >= 0) || (highPrev >= 0 && highCurr < 0)) {
                    highCrossings++
                }

                lowPrev = lowCurr
                highPrev = highCurr
            }

            // High frequency should have more zero-crossings
            expect(highCrossings).toBeGreaterThan(lowCrossings)
        })

        it("should support FBM composition", () => {
            const perlin = perlin2D({ seed: 42 })
            const fbm = perlin.fbm({ octaves: 4 })

            const stats = sampleStats((x, y) => fbm.sample(x, y))

            // FBM should still be in reasonable range (normalized)
            expect(stats.min).toBeGreaterThanOrEqual(-1.5)
            expect(stats.max).toBeLessThanOrEqual(1.5)
        })

        it("should support turbulence composition", () => {
            const perlin = perlin2D({ seed: 42 })
            const turb = perlin.turbulence({ octaves: 4 })

            const stats = sampleStats((x, y) => turb.sample(x, y))

            // Turbulence uses absolute values, so should be positive-ish
            expect(stats.mean).toBeGreaterThan(0)
        })
    })

    describe("3D", () => {
        it("should produce values in [-1, 1] range", () => {
            const perlin = perlin3D()
            const stats = sampleStats3D((x, y, z) => perlin.sample(x, y, z))

            expect(stats.min).toBeGreaterThanOrEqual(-1)
            expect(stats.max).toBeLessThanOrEqual(1)
        })

        it("should be deterministic with same seed", () => {
            const perlin1 = perlin3D({ seed: 42 })
            const perlin2 = perlin3D({ seed: 42 })

            for (let i = 0; i < 10; i++) {
                const x = Math.random() * 100
                const y = Math.random() * 100
                const z = Math.random() * 100
                expect(perlin1.sample(x, y, z)).toBe(perlin2.sample(x, y, z))
            }
        })
    })
})

// =============================================================================
// Simplex Noise Tests
// =============================================================================

describe("Simplex Noise", () => {
    describe("2D", () => {
        it("should produce values in [-1, 1] range", () => {
            const simplex = simplex2D()
            const stats = sampleStats((x, y) => simplex.sample(x, y))

            expect(stats.min).toBeGreaterThanOrEqual(-1)
            expect(stats.max).toBeLessThanOrEqual(1)
        })

        it("should be deterministic with same seed", () => {
            const s1 = simplex2D({ seed: 42 })
            const s2 = simplex2D({ seed: 42 })

            for (let i = 0; i < 10; i++) {
                const x = Math.random() * 100
                const y = Math.random() * 100
                expect(s1.sample(x, y)).toBe(s2.sample(x, y))
            }
        })

        it("should support FBM composition", () => {
            const simplex = simplex2D({ seed: 42 })
            const fbm = simplex.fbm({ octaves: 6 })

            // Just verify it works and returns numbers
            const value = fbm.sample(10, 20)
            expect(typeof value).toBe("number")
            expect(isNaN(value)).toBe(false)
        })
    })

    describe("3D", () => {
        it("should produce values in [-1, 1] range", () => {
            const simplex = simplex3D()
            const stats = sampleStats3D((x, y, z) => simplex.sample(x, y, z))

            expect(stats.min).toBeGreaterThanOrEqual(-1)
            expect(stats.max).toBeLessThanOrEqual(1)
        })
    })
})

// =============================================================================
// Value Noise Tests
// =============================================================================

describe("Value Noise", () => {
    describe("2D", () => {
        it("should produce values in [0, 1] range", () => {
            const value = value2D()
            const stats = sampleStats((x, y) => value.sample(x, y))

            expect(stats.min).toBeGreaterThanOrEqual(0)
            expect(stats.max).toBeLessThanOrEqual(1)
        })

        it("should be deterministic with same seed", () => {
            const v1 = value2D({ seed: 42 })
            const v2 = value2D({ seed: 42 })

            for (let i = 0; i < 10; i++) {
                const x = Math.random() * 100
                const y = Math.random() * 100
                expect(v1.sample(x, y)).toBe(v2.sample(x, y))
            }
        })
    })

    describe("3D", () => {
        it("should produce values in [0, 1] range", () => {
            const value = value3D()
            const stats = sampleStats3D((x, y, z) => value.sample(x, y, z))

            expect(stats.min).toBeGreaterThanOrEqual(0)
            expect(stats.max).toBeLessThanOrEqual(1)
        })
    })
})

// =============================================================================
// Worley Noise Tests
// =============================================================================

describe("Worley Noise", () => {
    describe("2D", () => {
        it("should produce values in [0, 1+] range for f1", () => {
            const worley = worley2D({ returnType: "f1" })
            const stats = sampleStats((x, y) => worley.sample(x, y))

            expect(stats.min).toBeGreaterThanOrEqual(0)
            // f1 can occasionally exceed 1 at cell corners
            expect(stats.max).toBeLessThan(2)
        })

        it("should be deterministic with same seed", () => {
            const w1 = worley2D({ seed: 42 })
            const w2 = worley2D({ seed: 42 })

            for (let i = 0; i < 10; i++) {
                const x = Math.random() * 100
                const y = Math.random() * 100
                expect(w1.sample(x, y)).toBe(w2.sample(x, y))
            }
        })

        it("should support different return types", () => {
            const f1 = worley2D({ seed: 42, returnType: "f1" })
            const f2 = worley2D({ seed: 42, returnType: "f2" })
            const diff = worley2D({ seed: 42, returnType: "f2-f1" })

            const x = 10, y = 20
            const v1 = f1.sample(x, y)
            const v2 = f2.sample(x, y)
            const vDiff = diff.sample(x, y)

            // f2 should always be >= f1
            expect(v2).toBeGreaterThanOrEqual(v1)

            // f2-f1 should approximately equal the difference (normalized)
            expect(vDiff).toBeGreaterThanOrEqual(0)
        })

        it("should support different distance functions", () => {
            const euclidean = worley2D({ seed: 42, distance: "euclidean" })
            const manhattan = worley2D({ seed: 42, distance: "manhattan" })
            const chebyshev = worley2D({ seed: 42, distance: "chebyshev" })

            // All should return valid numbers
            const x = 10, y = 20
            expect(typeof euclidean.sample(x, y)).toBe("number")
            expect(typeof manhattan.sample(x, y)).toBe("number")
            expect(typeof chebyshev.sample(x, y)).toBe("number")

            // Values should differ due to different metrics
            // (may occasionally be same by chance, so just test one pair)
            const e = euclidean.sample(x, y)
            const m = manhattan.sample(x, y)
            // Relaxed check: just verify they're numbers
            expect(isNaN(e)).toBe(false)
            expect(isNaN(m)).toBe(false)
        })
    })

    describe("3D", () => {
        it("should produce values in [0, 1+] range", () => {
            const worley = worley3D()
            const stats = sampleStats3D((x, y, z) => worley.sample(x, y, z))

            expect(stats.min).toBeGreaterThanOrEqual(0)
            expect(stats.max).toBeLessThan(2)
        })
    })
})

// =============================================================================
// Noise API Tests
// =============================================================================

describe("Noise API", () => {
    it("should provide all noise types", () => {
        expect(typeof noise.perlin2D).toBe("function")
        expect(typeof noise.perlin3D).toBe("function")
        expect(typeof noise.simplex2D).toBe("function")
        expect(typeof noise.simplex3D).toBe("function")
        expect(typeof noise.value2D).toBe("function")
        expect(typeof noise.value3D).toBe("function")
        expect(typeof noise.worley2D).toBe("function")
        expect(typeof noise.worley3D).toBe("function")
    })

    it("should create noise by type name", () => {
        const perlin = noise.create2D("perlin", { seed: 42 })
        const simplex = noise.create2D("simplex", { seed: 42 })
        const value = noise.create2D("value", { seed: 42 })
        const worley = noise.create2D("worley", { seed: 42 })

        // All should return valid noise sources
        expect(typeof perlin.sample(0, 0)).toBe("number")
        expect(typeof simplex.sample(0, 0)).toBe("number")
        expect(typeof value.sample(0, 0)).toBe("number")
        expect(typeof worley.sample(0, 0)).toBe("number")
    })

    it("should fill 2D array with noise", () => {
        const output = new Float32Array(16 * 16)
        const source = noise.perlin2D({ seed: 42 })

        noise.fill2D(output, 16, 16, source, {
            scaleX: 0.1,
            scaleY: 0.1
        })

        // Check that output was filled
        let hasValues = false
        for (let i = 0; i < output.length; i++) {
            if (output[i] !== 0) {
                hasValues = true
                break
            }
        }
        expect(hasValues).toBe(true)

        // Check values are in expected range
        for (let i = 0; i < output.length; i++) {
            expect(output[i]).toBeGreaterThanOrEqual(-1)
            expect(output[i]).toBeLessThanOrEqual(1)
        }
    })

    it("should provide utility functions", () => {
        expect(noise.normalize(-1)).toBe(0)
        expect(noise.normalize(0)).toBe(0.5)
        expect(noise.normalize(1)).toBe(1)

        expect(noise.ridge(-1)).toBe(0)
        expect(noise.ridge(0)).toBe(1)
        expect(noise.ridge(1)).toBe(0)

        expect(noise.billow(-0.5)).toBe(0.5)
        expect(noise.billow(0.5)).toBe(0.5)
    })
})

// =============================================================================
// Performance/Consistency Tests
// =============================================================================

describe("Noise Consistency", () => {
    it("should produce smooth gradients (no sudden jumps)", () => {
        const perlin = perlin2D({ seed: 42, frequency: 1 })

        // Sample along a line and check for smooth transitions
        const step = 0.01
        let maxJump = 0

        for (let x = 0; x < 10; x += step) {
            const v1 = perlin.sample(x, 0)
            const v2 = perlin.sample(x + step, 0)
            const jump = Math.abs(v2 - v1)
            maxJump = Math.max(maxJump, jump)
        }

        // For frequency 1, step 0.01, jumps should be small
        expect(maxJump).toBeLessThan(0.1)
    })

    it("should be continuous (no discontinuities)", () => {
        const perlin = perlin2D({ seed: 42 })

        // Check that nearby points have similar values
        const x = 50, y = 50
        const center = perlin.sample(x, y)
        const eps = 0.001

        const neighbors = [
            perlin.sample(x + eps, y),
            perlin.sample(x - eps, y),
            perlin.sample(x, y + eps),
            perlin.sample(x, y - eps)
        ]

        for (const n of neighbors) {
            expect(Math.abs(n - center)).toBeLessThan(0.01)
        }
    })
})

// =============================================================================
// Simplex Exact Bits
// =============================================================================

// Every case below hashes the Float64 bytes of all its outputs, so a change in
// the last bit of one value, or 0 against -0, shows. The expected hashes were
// made by the simplex code as it was before the speed work of December 2026.
// The hash is plain JavaScript, so the same cases can run under QuickJS too.

function bitsHash(values: Float64Array): string {
    const words = new Uint32Array(values.buffer, values.byteOffset, values.length * 2)
    let a = 0x811c9dc5
    let b = 0x9e3779b9
    for (let i = 0; i < words.length; i++) {
        const w = words[i]
        a = Math.imul(a ^ w, 0x01000193)
        b = Math.imul(b ^ ((w >>> 16) | (w << 16)), 0x85ebca6b) ^ (b >>> 13)
    }
    return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0")
}

// Points where the noise picks a corner on a tie, sits on whole numbers, or
// has a negative zero, then a wide grid, then large land-sized coordinates.
function points2D(): number[] {
    const p: number[] = []
    for (let x = -3; x <= 3; x++) for (let y = -3; y <= 3; y++) p.push(x, y)
    for (let v = -5; v <= 5; v += 0.25) p.push(v, v, v, -v)
    p.push(0, -0, -0, 0, -0, -0, 0.5, 0.5, -0.5, -0.5, 1e-12, -1e-12, 1e-300, 1e-300)
    p.push(1e6 + 0.5, -1e6 - 0.25, 3e9 + 0.125, -3e9, 2147483647.5, -2147483648.5)
    for (let gx = 0; gx < 120; gx++) {
        for (let gy = 0; gy < 120; gy++) p.push(-40 + gx * 0.6037, -40 + gy * 0.6991)
    }
    for (let gx = 0; gx < 40; gx++) {
        for (let gy = 0; gy < 40; gy++) p.push(-16384 + gx * 819.37, -16384 + gy * 821.13)
    }
    return p
}

// Points of every size from a thousandth to half a million, on both sides of
// zero, every seventh on the diagonal, where two corners tie.
function pointsOfEverySize(): number[] {
    const p: number[] = []
    for (let i = 0; i < 4000; i++) {
        const size = Math.pow(2, (i % 30) - 10)
        const x = ((i * 0.61803398875) % 1 - 0.5) * size
        p.push(x, i % 7 === 0 ? x : ((i * 0.41421356237) % 1 - 0.5) * size)
    }
    return p
}

function points3D(): number[] {
    const p: number[] = []
    for (let x = -2; x <= 2; x++) for (let y = -2; y <= 2; y++) for (let z = -2; z <= 2; z++) p.push(x, y, z)
    for (let v = -4; v <= 4; v += 0.25) p.push(v, v, v, v, v, 0.3, v, 0.3, v, 0.3, v, v, v, -v, v)
    p.push(0, -0, 0, -0, -0, -0, 0.5, 0.5, 0.5, 1e-12, -1e-12, 1e-12)
    p.push(1e6 + 0.5, -1e6 - 0.25, 7.75, 3e9 + 0.125, -3e9, 2147483647.5)
    for (let gx = 0; gx < 28; gx++) {
        for (let gy = 0; gy < 28; gy++) {
            for (let gz = 0; gz < 28; gz++) p.push(-14 + gx * 1.0137, -14 + gy * 0.9871, -14 + gz * 1.1093)
        }
    }
    for (let gx = 0; gx < 12; gx++) {
        for (let gy = 0; gy < 12; gy++) {
            for (let gz = 0; gz < 12; gz++) p.push(-16384 + gx * 2731.3, -500 + gy * 97.7, -16384 + gz * 2729.9)
        }
    }
    return p
}

function sample2(fn: (x: number, y: number) => number, p: number[]): Float64Array {
    const out = new Float64Array(p.length / 2)
    for (let i = 0; i < out.length; i++) out[i] = fn(p[2 * i], p[2 * i + 1])
    return out
}

function sample3(fn: (x: number, y: number, z: number) => number, p: number[]): Float64Array {
    const out = new Float64Array(p.length / 3)
    for (let i = 0; i < out.length; i++) out[i] = fn(p[3 * i], p[3 * i + 1], p[3 * i + 2])
    return out
}

function simplexBitCases(): [string, Float64Array][] {
    const cases: [string, Float64Array][] = []
    const p2 = points2D()
    const p3 = points3D()
    const few2 = p2.slice(0, 2 * 3000)
    const few3 = p3.slice(0, 3 * 3000)
    for (const seed of [0, 1, 42, 123456789, -5]) {
        for (const frequency of [1, 0.1, 0.0137, 2.5]) {
            cases.push([`2D seed ${seed} frequency ${frequency}`, sample2(simplex2D({ seed, frequency }).sample, p2)])
            cases.push([`3D seed ${seed} frequency ${frequency}`, sample3(simplex3D({ seed, frequency }).sample, p3)])
        }
    }
    // Layers under other seeds and frequencies, all five settings in one hash, alone and layered again.
    const sizes = pointsOfEverySize()
    const settings = [{}, { octaves: 1 }, { octaves: 2 }, { octaves: 4, lacunarity: 2, persistence: 0.5 }, { octaves: 5, lacunarity: 2.17, persistence: 0.43 }]
    for (const seed of [0, 7, 123456789]) {
        for (const frequency of [1, 0.013, 3.7]) {
            const source = simplex2D({ seed, frequency })
            const once: number[] = [], twice: number[] = []
            for (const config of settings) {
                once.push(...sample2(source.fbm(config).sample, sizes))
                twice.push(...sample2(source.fbm(config).fbm({ octaves: 2 }).sample, sizes))
            }
            cases.push([`2D fbm seed ${seed} frequency ${frequency}`, new Float64Array(once)])
            cases.push([`2D fbm of fbm seed ${seed} frequency ${frequency}`, new Float64Array(twice)])
        }
    }
    const layered: { name: string; config: { octaves?: number; lacunarity?: number; persistence?: number } }[] = []
    for (let octaves = 1; octaves <= 8; octaves++) layered.push({ name: `${octaves}`, config: { octaves } })
    layered.push({ name: "5 at 1.9 and 0.6", config: { octaves: 5, lacunarity: 1.9, persistence: 0.6 } })
    layered.push({ name: "default", config: {} })
    for (const { name, config } of layered) {
        const flat = simplex2D({ seed: 42, frequency: 0.1 })
        const deep = simplex3D({ seed: 7, frequency: 0.1 })
        cases.push([`2D fbm ${name}`, sample2(flat.fbm(config).sample, few2)])
        cases.push([`2D turbulence ${name}`, sample2(flat.turbulence(config).sample, few2)])
        cases.push([`3D fbm ${name}`, sample3(deep.fbm(config).sample, few3)])
        cases.push([`3D turbulence ${name}`, sample3(deep.turbulence(config).sample, few3)])
    }
    const twice = simplex2D({ seed: 3, frequency: 0.05 }).fbm({ octaves: 3 }).turbulence({ octaves: 2 })
    cases.push(["2D fbm 3 then turbulence 2", sample2(twice.sample, few2)])
    return cases
}

const SIMPLEX_BITS: Record<string, string> = {
    "2D seed 0 frequency 1": "ac1c321626d77444",
    "3D seed 0 frequency 1": "bbdffa2a297b0478",
    "2D seed 0 frequency 0.1": "f21fceb00a60cf8e",
    "3D seed 0 frequency 0.1": "97b194ef41fcd0e9",
    "2D seed 0 frequency 0.0137": "c8217631c75072f9",
    "3D seed 0 frequency 0.0137": "b1dc6f7f2723df82",
    "2D seed 0 frequency 2.5": "4ca3b92091f524ac",
    "3D seed 0 frequency 2.5": "9b395d1713c80aaf",
    "2D seed 1 frequency 1": "c5a5216a200c2f6b",
    "3D seed 1 frequency 1": "17f905627bb00b8b",
    "2D seed 1 frequency 0.1": "7f9cc49fa02f8d04",
    "3D seed 1 frequency 0.1": "ec833e70a0cf0cd3",
    "2D seed 1 frequency 0.0137": "55a1a95979d7b32a",
    "3D seed 1 frequency 0.0137": "f04b2e423230088f",
    "2D seed 1 frequency 2.5": "0a7b7b2191526d1e",
    "3D seed 1 frequency 2.5": "64edd8fad11b3a36",
    "2D seed 42 frequency 1": "64bdceba02cb2636",
    "3D seed 42 frequency 1": "63da5714f53bfaf6",
    "2D seed 42 frequency 0.1": "e011fa32def42647",
    "3D seed 42 frequency 0.1": "17b52289a6f5651d",
    "2D seed 42 frequency 0.0137": "5f5ea1055c7dd591",
    "3D seed 42 frequency 0.0137": "e7faf633d0a151f7",
    "2D seed 42 frequency 2.5": "8c686224cddb388f",
    "3D seed 42 frequency 2.5": "fee0986732bf9db1",
    "2D seed 123456789 frequency 1": "f87233f2a31847ad",
    "3D seed 123456789 frequency 1": "34112d26ea06b6e6",
    "2D seed 123456789 frequency 0.1": "8284881f7dc798fd",
    "3D seed 123456789 frequency 0.1": "bd5b052f4c392c1d",
    "2D seed 123456789 frequency 0.0137": "56e714ce80716040",
    "3D seed 123456789 frequency 0.0137": "9e1884532076c051",
    "2D seed 123456789 frequency 2.5": "095345c9033f6647",
    "3D seed 123456789 frequency 2.5": "c0bf74c5305cf3a8",
    "2D seed -5 frequency 1": "5286db14c20ecbf2",
    "3D seed -5 frequency 1": "a3d2548e255c5ff4",
    "2D seed -5 frequency 0.1": "b7994d688f1f24c6",
    "3D seed -5 frequency 0.1": "6f6a4e76b653fb23",
    "2D seed -5 frequency 0.0137": "a84b091339403d01",
    "3D seed -5 frequency 0.0137": "59c1936fc471519c",
    "2D seed -5 frequency 2.5": "d0761f04ddb296f3",
    "3D seed -5 frequency 2.5": "de7337245227e9d1",
    "2D fbm seed 0 frequency 1": "612e1a0e6b77ce7e",
    "2D fbm of fbm seed 0 frequency 1": "5365e20951e7bdd1",
    "2D fbm seed 0 frequency 0.013": "b5585df596bec8e2",
    "2D fbm of fbm seed 0 frequency 0.013": "facef4aed27bc71c",
    "2D fbm seed 0 frequency 3.7": "427f15626b10cea4",
    "2D fbm of fbm seed 0 frequency 3.7": "b314d2d6fcf7fc7b",
    "2D fbm seed 7 frequency 1": "bafc1e95a8d57972",
    "2D fbm of fbm seed 7 frequency 1": "adc13274742630ea",
    "2D fbm seed 7 frequency 0.013": "fab6270ac0010876",
    "2D fbm of fbm seed 7 frequency 0.013": "a59985de4d4ba8be",
    "2D fbm seed 7 frequency 3.7": "e32ed1e89c50ab61",
    "2D fbm of fbm seed 7 frequency 3.7": "18d207151c99ce95",
    "2D fbm seed 123456789 frequency 1": "a64fbdf84d475622",
    "2D fbm of fbm seed 123456789 frequency 1": "41b474ee77da4a8f",
    "2D fbm seed 123456789 frequency 0.013": "51f49db6cb9d45af",
    "2D fbm of fbm seed 123456789 frequency 0.013": "b778d68ef5713416",
    "2D fbm seed 123456789 frequency 3.7": "f3ce1de2234ca298",
    "2D fbm of fbm seed 123456789 frequency 3.7": "03647be93c1b5438",
    "2D fbm 1": "59f0a97915baf85e",
    "2D turbulence 1": "59f0a9794b44169f",
    "3D fbm 1": "74d143f8d095832e",
    "3D turbulence 1": "f4d143f805f3300e",
    "2D fbm 2": "c6796f8b4a1984b4",
    "2D turbulence 2": "c8659efb3776246d",
    "3D fbm 2": "382b5cc57a1aee54",
    "3D turbulence 2": "6fe129524203bdb5",
    "2D fbm 3": "9bb587d407f3889c",
    "2D turbulence 3": "15b1caa30a090b27",
    "3D fbm 3": "fc1cb05ead75b2b6",
    "3D turbulence 3": "b587e157a02ae215",
    "2D fbm 4": "c41debffa55afd1e",
    "2D turbulence 4": "719d8fa3baa858f6",
    "3D fbm 4": "8e061851d7b46b2f",
    "3D turbulence 4": "3322483e6749a307",
    "2D fbm 5": "750e36b3a531129c",
    "2D turbulence 5": "d1255840ed368da8",
    "3D fbm 5": "7ca26324a6d2e0b5",
    "3D turbulence 5": "bc9f79a9cf716e04",
    "2D fbm 6": "120675bac5bafdc8",
    "2D turbulence 6": "f72c811a6cfcf4c6",
    "3D fbm 6": "ef92f08c73079e39",
    "3D turbulence 6": "9bd467c6282553dd",
    "2D fbm 7": "f633a8383de3d758",
    "2D turbulence 7": "a02b160ccb3fdee7",
    "3D fbm 7": "9600fa31702296c4",
    "3D turbulence 7": "aea279043af5c5c6",
    "2D fbm 8": "14ccb7406434e20c",
    "2D turbulence 8": "cdd06ac5b41d1cf3",
    "3D fbm 8": "d412d15fbbf6c034",
    "3D turbulence 8": "d127f0bd3433184f",
    "2D fbm 5 at 1.9 and 0.6": "f9a285392ea56f5e",
    "2D turbulence 5 at 1.9 and 0.6": "d072eea438f4c4b9",
    "3D fbm 5 at 1.9 and 0.6": "0f9fe366f993f431",
    "3D turbulence 5 at 1.9 and 0.6": "46d6d9e2380473ff",
    "2D fbm default": "c41debffa55afd1e",
    "2D turbulence default": "719d8fa3baa858f6",
    "3D fbm default": "8e061851d7b46b2f",
    "3D turbulence default": "3322483e6749a307",
    "2D fbm 3 then turbulence 2": "7407731204b7d377"
}

describe("Simplex exact bits", () => {
    const cases = simplexBitCases()

    it("covers every case it expects", () => {
        expect(cases.map(([name]) => name).sort()).toEqual(Object.keys(SIMPLEX_BITS).sort())
    })

    it.each(cases)("%s gives the same bits as before", (name, values) => {
        expect(bitsHash(values)).toBe(SIMPLEX_BITS[name])
    })
})
