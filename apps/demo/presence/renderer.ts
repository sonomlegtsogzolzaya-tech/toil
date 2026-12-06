import { withEyes, type HumanMesh } from './geometry.js';
import { SKIN_VERTEX, SKIN_FRAGMENT } from './skin-shaders.js';
export type PresenceFrame = {
  width: number;
  height: number;
  dpr: number;
  scale: number;
  distance: number;
  x: number;
  y: number;
  time: number;
  yaw: number;
  pitch: number;
  roll: number;
  jaw: number;
  round: number;
  blink: number;
  expression: number;
};
export type SkinRenderer = { draw(frame: PresenceFrame): void; destroy(): void };
export function createSkinRenderer(
  canvas: HTMLCanvasElement,
  mesh: HumanMesh,
  images: HTMLImageElement[],
  onError: (message: string) => void = () => {},
): SkinRenderer | null {
  const full = withEyes(mesh);
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: true,
    premultipliedAlpha: false,
    powerPreference: 'low-power',
  });
  if (!gl) return null;
  const shaders: WebGLShader[] = [],
    buffers: WebGLBuffer[] = [],
    textures: WebGLTexture[] = [];
  let program: WebGLProgram | null = null,
    vao: WebGLVertexArrayObject | null = null;
  const destroy = () => {
    buffers.forEach((b) => gl.deleteBuffer(b));
    textures.forEach((t) => gl.deleteTexture(t));
    shaders.forEach((s) => gl.deleteShader(s));
    gl.deleteProgram(program);
    gl.deleteVertexArray(vao);
  };
  try {
    for (const [kind, source] of [
      [gl.VERTEX_SHADER, SKIN_VERTEX],
      [gl.FRAGMENT_SHADER, SKIN_FRAGMENT],
    ] as const) {
      const shader = gl.createShader(kind);
      if (!shader) throw new Error('No shader');
      shaders.push(shader);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
        throw new Error(gl.getShaderInfoLog(shader) || 'Shader failed');
    }
    program = gl.createProgram();
    if (!program) throw new Error('No program');
    shaders.forEach((s) => gl.attachShader(program!, s));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
      throw new Error(gl.getProgramInfoLog(program) || 'Link failed');
    gl.useProgram(program);
    vao = gl.createVertexArray();
    if (!vao) throw new Error('No VAO');
    gl.bindVertexArray(vao);
    for (const [index, size, data] of [
      [0, 3, full.positions],
      [1, 3, full.normals],
      [2, 2, full.uv],
      [3, 1, full.materials],
    ] as const) {
      const buffer = gl.createBuffer();
      if (!buffer) throw new Error('No buffer');
      buffers.push(buffer);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(index);
      gl.vertexAttribPointer(index, size, gl.FLOAT, false, 0, 0);
    }
    const indexBuffer = gl.createBuffer();
    if (!indexBuffer) throw new Error('No indices');
    buffers.push(indexBuffer);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, full.indices, gl.STATIC_DRAW);
    const anisotropy = gl.getExtension('EXT_texture_filter_anisotropic');
    images.forEach((image, i) => {
      const texture = gl.createTexture();
      if (!texture) throw new Error('No texture');
      textures.push(texture);
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (anisotropy)
        gl.texParameterf(
          gl.TEXTURE_2D,
          anisotropy.TEXTURE_MAX_ANISOTROPY_EXT,
          Math.min(4, gl.getParameter(anisotropy.MAX_TEXTURE_MAX_ANISOTROPY_EXT)),
        );
      gl.uniform1i(gl.getUniformLocation(program!, ['uAlbedo', 'uNormal', 'uSpecular'][i]), i);
    });
    const uniforms = Object.fromEntries(
      ['uViewport', 'uCenter', 'uDistance', 'uPose', 'uFace', 'uGaze'].map((n) => [
        n,
        gl.getUniformLocation(program!, n),
      ]),
    );
    return {
      destroy,
      draw(f) {
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.useProgram(program);
        gl.bindVertexArray(vao);
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
        gl.disable(gl.CULL_FACE);
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        textures.forEach((texture, i) => {
          gl.activeTexture(gl.TEXTURE0 + i);
          gl.bindTexture(gl.TEXTURE_2D, texture);
        });
        gl.uniform4f(uniforms.uViewport, f.width, f.height, f.dpr, f.scale);
        gl.uniform2f(uniforms.uCenter, f.x, f.y);
        gl.uniform1f(uniforms.uDistance, f.distance);
        gl.uniform4f(uniforms.uPose, f.time, f.yaw, f.pitch, f.roll);
        gl.uniform4f(uniforms.uFace, f.jaw, f.round, f.blink, f.expression);
        gl.uniform2f(uniforms.uGaze, -f.yaw * 0.24 + Math.sin(f.time * 0.61) * 0.012, -f.pitch * 0.55 + Math.sin(f.time * 0.43) * 0.008);
        gl.drawElements(gl.TRIANGLES, full.indices.length, gl.UNSIGNED_SHORT, 0);
      },
    };
  } catch (error) {
    onError(error instanceof Error ? error.message : String(error));
    destroy();
    return null;
  }
}
