import { describe, expect, it } from "vitest";
import { SHAPES_2D, SHAPES_3D, isShapeTool, shapePath, solidVertices, solidEdges } from "../utils/shapePath";
import type { ShapeTool } from "../utils/shapePath";
describe("mathematical wireframe geometry",()=>{
  const a={x:10,y:20},b={x:180,y:130};
  it("renders each shape as a finite, portable SVG path",()=>{
    for(const tool of [...SHAPES_2D,...SHAPES_3D,"polygon:12","prism:12"] as const){
      const path=shapePath(tool,a,b);
      expect(path,tool).toMatch(/^M /);
      expect(path,tool).not.toMatch(/NaN|Infinity|undefined/);
      expect(shapePath(tool,a,a)).toBeNull();
    }
    expect(isShapeTool("prism:2")).toBe(false);
    expect(isShapeTool("polygon:13")).toBe(false);
  });
  it.each<[ShapeTool,number,number]>([
    ["tetrahedron",4,6],["cube",8,12],["cuboid",8,12],["octahedron",6,12],
    ["prism:3",6,9],["prism:7",14,21],["pyramid",5,8],["decahedron",7,15],
    ["dodecahedron",20,30],["icosahedron",12,30],
  ])("%s has all vertices and edges, including hidden edges",(tool,v,e)=>{
    const vertices=solidVertices(tool), edges=solidEdges(vertices);
    expect(vertices).toHaveLength(v);
    expect(edges).toHaveLength(e);
    expect(edges.some(edge=>edge.hidden)).toBe(true);
    expect(edges.some(edge=>!edge.hidden)).toBe(true);
    expect(new Set(edges.map(edge=>edge.a+":"+edge.b)).size).toBe(e);
  });
});
