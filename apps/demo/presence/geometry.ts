export type HumanMesh = {
  positions: Float32Array;
  normals: Float32Array;
  uv: Float32Array;
  indices: Uint16Array;
};
export function readHumanMesh(buffer: ArrayBuffer): HumanMesh {
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error('Invalid human mesh');
  const length = view.getUint32(12, true);
  const gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, length)));
  const binary = length + 28;
  const primitive = gltf.meshes[0].primitives[0];
  const read = (index: number) => {
    const a = gltf.accessors[index],
      b = gltf.bufferViews[a.bufferView];
    const offset = binary + (b.byteOffset || 0) + (a.byteOffset || 0);
    return a.componentType === 5123
      ? new Uint16Array(buffer, offset, a.count)
      : new Float32Array(buffer, offset, a.count * (a.type === 'VEC3' ? 3 : 2));
  };
  const positions = (read(primitive.attributes.POSITION) as Float32Array).slice();
  for (let i = 0; i < positions.length; i++) positions[i] /= 3.972547;
  return {
    positions,
    normals: read(primitive.attributes.NORMAL) as Float32Array,
    uv: read(primitive.attributes.TEXCOORD_0) as Float32Array,
    indices: read(primitive.indices) as Uint16Array,
  };
}

/** Preserve the scanned eyelids, fit separate eyeballs to their asymmetric
 * sockets, and retain the original scanned upper torso. */
export function withEyes(mesh: HumanMesh): HumanMesh & { materials: Float32Array } {
  const positions = Array.from(mesh.positions), normals = Array.from(mesh.normals),
    uv = Array.from(mesh.uv), indices = Array.from(mesh.indices),
    materials = Array(mesh.positions.length / 3).fill(0) as number[];
  type Vec = [number, number, number];
  const vertex = (p: Vec, n: Vec, tex: [number,number], material: number) => {
    const i=materials.length; positions.push(...p); normals.push(...n); uv.push(...tex); materials.push(material); return i;
  };
  function grid(rows:number, cols:number, material:number, sample:(s:number,t:number)=>{p:Vec,n:Vec,tex:[number,number]}) {
    const base=materials.length;
    for(let j=0;j<=rows;j++) for(let i=0;i<=cols;i++){
      const {p,n,tex}=sample(j/rows,i/cols);vertex(p,n,tex,material);
      if(j<rows&&i<cols){const a=base+j*(cols+1)+i,b=a+1,c=a+cols+1,d=c+1;indices.push(a,c,b,b,c,d);}
    }
  }
  // The closed scan has real upper and lower lid rims, not symmetric sockets.
  // Fit each globe behind those rims rather than adding a second lid on top.
  const radius=.079;
  for(const sign of [-1,1]) {
    const center=sign*(sign<0?.177:.149),eyeY=sign<0?.425:.423,eyeZ=sign<0?.410:.409;
    grid(42,64,1,(s,t)=>{
      const phi=s*Math.PI,theta=t*Math.PI*2;
      const n:Vec=[Math.sin(phi)*Math.cos(theta),Math.cos(phi),Math.sin(phi)*Math.sin(theta)];
      // A subtle anterior corneal bulge gives the iris a refractive-looking dome.
      const bulge=n[2]>0? .0025*Math.exp(-((n[0]*n[0]+n[1]*n[1])/0.12)):0;
      return {p:[center+n[0]*radius,eyeY+n[1]*radius,eyeZ+n[2]*radius+bulge],n,tex:[t,s]};
    });
  }
  // The real scanned bust already includes the neck, clavicles and shoulders.
  // Leave that anatomy intact and fade its lower boundary in the renderer.
  return {positions:new Float32Array(positions),normals:new Float32Array(normals),uv:new Float32Array(uv),indices:new Uint16Array(indices),materials:new Float32Array(materials)};
}
