// The Doppler instrument's pure math — slope, acceleration, extraction.
import { describe, it, expect } from "vitest";
import { normalizedSlope, accelSignal, decideTrajectory, extractYCCompanies, extractShowHNNames } from "../lib/sources/trends";

describe("normalizedSlope", () => {
  it("rising series → positive, scale-invariant", () => {
    const small = normalizedSlope([10, 12, 18, 25]);
    const big   = normalizedSlope([1000, 1200, 1800, 2500]);
    expect(small).toBeGreaterThan(0.2);
    expect(small).toBeCloseTo(big, 10);
  });
  it("declining series → negative", () => {
    expect(normalizedSlope([25, 18, 12, 10])).toBeLessThan(-0.2);
  });
  it("flat or empty series → 0", () => {
    expect(normalizedSlope([5, 5, 5, 5])).toBe(0);
    expect(normalizedSlope([])).toBe(0);
    expect(normalizedSlope([0, 0, 0, 0])).toBe(0);
  });
  it("clamps to ±1", () => {
    expect(normalizedSlope([0, 0, 0, 1000])).toBeLessThanOrEqual(1);
    expect(normalizedSlope([1000, 0, 0, 0])).toBeGreaterThanOrEqual(-1);
  });
});

describe("accelSignal", () => {
  it("2x publication growth saturates at +1", () => {
    expect(accelSignal(40, 19)).toBe(1);
  });
  it("flat output ≈ 0, halved output ≤ -0.9", () => {
    expect(Math.abs(accelSignal(20, 20))).toBeLessThan(0.1);
    expect(accelSignal(10, 21)).toBeLessThanOrEqual(-0.9);
  });
  it("handles zero windows without exploding", () => {
    expect(accelSignal(0, 0)).toBe(0);
    expect(accelSignal(5, 0)).toBeGreaterThan(0);
  });
});

describe("decideTrajectory", () => {
  it("both signals up → rising; both down → declining", () => {
    expect(decideTrajectory(0.5, 0.6)).toBe("rising");
    expect(decideTrajectory(-0.5, -0.6)).toBe("declining");
  });
  it("weak / missing signals → stable", () => {
    expect(decideTrajectory(0.1, 0.05)).toBe("stable");
    expect(decideTrajectory(undefined, undefined)).toBe("stable");
  });
  it("single witness still decides", () => {
    expect(decideTrajectory(0.5, undefined)).toBe("rising");
    expect(decideTrajectory(undefined, -0.8)).toBe("declining");
  });
});

describe("extraction from real HN titles", () => {
  it("pulls YC companies out of Launch HN posts", () => {
    expect(extractYCCompanies([
      "Launch HN: Vectara (YC W23) – RAG as a service",
      "Launch HN: Lindy (YC S22)",
      "Something unrelated about RAG",
      "Launch HN: Vectara (YC W23) – duplicate run",
    ])).toEqual(["Vectara", "Lindy"]);
  });
  it("pulls product names out of Show HN posts", () => {
    expect(extractShowHNNames([
      "Show HN: Ollama – run LLMs locally",
      "Show HN: My weekend RAG playground, built in Rust",
      "Not a show post",
    ])).toEqual(["Ollama", "My weekend RAG playground"]);
  });
});
