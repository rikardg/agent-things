import { describe, expect, it } from "bun:test";
import { agentShare, renderColumns } from "./width.ts";

describe("agentShare", () => {
  it("gives the viewer its columns and the agent its minimum", () => {
    expect(agentShare(300)).toBeCloseTo(1 - 104 / 300, 5);
    expect(agentShare(200)).toBeCloseTo(0.48, 5);
  });

  it("never gives the viewer more than a fifth of a very wide pane", () => {
    expect(agentShare(1200)).toBe(0.8);
  });

  it("never takes the agent below half of a narrow pane", () => {
    expect(agentShare(120)).toBe(0.5);
  });

  it("lets the viewer take a third of a cramped pane", () => {
    expect(agentShare(90)).toBeCloseTo(60 / 90, 5);
  });

  it("defaults to half when the width is unknown", () => {
    expect(agentShare(0)).toBe(0.5);
  });
});

describe("renderColumns", () => {
  it("caps at the viewer's wrap width and floors at a readable minimum", () => {
    expect(renderColumns(200)).toBe(100);
    expect(renderColumns(60)).toBe(56);
    expect(renderColumns(10)).toBe(20);
  });
});
