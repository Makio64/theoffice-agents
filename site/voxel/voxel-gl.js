/**
 * Minimal zero-dependency WebGL2 fallback renderer matching voxel-core.js's
 * packed 16 B/box format and API surface. Only dynamically imported when
 * WebGPU is unavailable, so WebGPU browsers never download it.
 */
import { BOX_STRIDE_U32, QUAD_STRIDE_F32 } from './voxel-core.js'

const VS_SKY = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  vUv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  gl_Position = vec4(p, 0.999999, 1.0);
}`

const FS_SKY = `#version 300 es
precision highp float;
uniform sampler2D uSkyTex;
in vec2 vUv;
out vec4 fragColor;
void main() { fragColor = vec4(texture(uSkyTex, vUv).rgb, 1.0); }`

const VS_BOX = `#version 300 es
precision highp float;
precision highp int;
uniform mat4 uViewProj;
uniform vec4 uCamPos;
uniform vec3 uLightDir;
layout(location = 0) in uvec4 aBox;
out vec3 vWorldPos;
out vec3 vNormal;
out vec3 vColor;
flat out uint vFlags;

vec3 srgbToLinear(vec3 c) {
  return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, step(c, vec3(0.04045)));
}
float signExt16(uint v) { return float(int(v << 16u) >> 16); }

void main() {
  float ax = signExt16(aBox.x & 0xffffu) * 0.0625;
  float ay = signExt16(aBox.x >> 16u) * 0.0625;
  float aw = float(aBox.y & 0xffffu) * 0.0625;
  float ah = float(aBox.y >> 16u) * 0.0625;
  float az = signExt16(aBox.z & 0xffffu) * 0.03125;
  float at = float(aBox.z >> 16u) * 0.03125;
  vec3 p0 = vec3(ax, -(ay + ah), az - at);
  vec3 p1 = vec3(ax + aw, -ay, az);
  vec3 rgb = vec3(float((aBox.w >> 16u) & 0xffu), float((aBox.w >> 8u) & 0xffu), float(aBox.w & 0xffu)) / 255.0;
  vColor = srgbToLinear(rgb);
  vFlags = aBox.w >> 24u;

  int face = gl_VertexID / 6;
  int vi = gl_VertexID % 6;
  vec2 q = (vi == 1 || vi == 4) ? vec2(1.0, vi == 1 ? 0.0 : 1.0) : (vi == 2 ? vec2(1.0, 1.0) : (vi == 5 ? vec2(0.0, 1.0) : vec2(0.0, 0.0)));
  if (vi == 1) q = vec2(1.0, 0.0);
  else if (vi == 2 || vi == 4) q = vec2(1.0, 1.0);
  else if (vi == 5) q = vec2(0.0, 1.0);
  else q = vec2(0.0, 0.0);

  vec3 c = (p0 + p1) * 0.5;
  vec3 wp;
  vec3 n = vec3(0.0);
  if (face == 0) {
    float sx = uCamPos.x >= c.x ? 1.0 : 0.0;
    wp = vec3(mix(p0.x, p1.x, sx), mix(p0.y, p1.y, q.y), mix(p0.z, p1.z, q.x));
    n.x = sx > 0.5 ? 1.0 : -1.0;
  } else if (face == 1) {
    float sy = uCamPos.y >= c.y ? 1.0 : 0.0;
    wp = vec3(mix(p0.x, p1.x, q.x), mix(p0.y, p1.y, sy), mix(p0.z, p1.z, q.y));
    n.y = sy > 0.5 ? 1.0 : -1.0;
  } else {
    float sz = uCamPos.z >= c.z ? 1.0 : 0.0;
    wp = vec3(mix(p0.x, p1.x, q.x), mix(p0.y, p1.y, q.y), mix(p0.z, p1.z, sz));
    n.z = sz > 0.5 ? 1.0 : -1.0;
  }
  vWorldPos = wp;
  vNormal = n;
  vec4 clip = uViewProj * vec4(wp, 1.0);
  clip.z = clip.z * 2.0 - clip.w;
  gl_Position = clip;
}`

const FS_BOX = `#version 300 es
precision highp float;
precision highp int;
uniform vec4 uCamPos;
uniform vec3 uLightDir;
uniform vec2 uScreenSize;
uniform sampler2D uSkyTex;
in vec3 vWorldPos;
in vec3 vNormal;
in vec3 vColor;
flat in uint vFlags;
out vec4 fragColor;

vec3 linearToSrgb(vec3 c) {
  vec3 cl = clamp(c, vec3(0.0), vec3(1.0));
  return mix(1.055 * pow(cl, vec3(1.0 / 2.4)) - 0.055, cl * 12.92, step(cl, vec3(0.0031308)));
}

void main() {
  if ((vFlags & 2u) != 0u) { fragColor = vec4(linearToSrgb(vColor), 1.0); return; }
  float hemi = mix(0.47932, 1.0, vNormal.y * 0.5 + 0.5) * 0.93;
  float ndl = max(0.0, dot(vNormal, uLightDir));
  vec3 litSrgb = linearToSrgb(vColor * (hemi + ndl * 0.233) * 1.12);
  float behind = smoothstep(20.0, 230.0, -vWorldPos.z) * 0.8;
  float aside = smoothstep(480.0, 980.0, abs(vWorldPos.x - uCamPos.w));
  float fogF = max(behind, aside);
  if (fogF > 0.001) {
    vec2 suv = vec2(gl_FragCoord.x / uScreenSize.x, 1.0 - gl_FragCoord.y / uScreenSize.y);
    litSrgb = mix(litSrgb, texture(uSkyTex, suv).rgb, fogF);
  }
  fragColor = vec4(litSrgb, 1.0);
}`

const VS_QUAD = `#version 300 es
precision highp float;
uniform mat4 uViewProj;
layout(location = 0) in vec4 aPosW;   // x, y, z, w
layout(location = 1) in vec4 aHuv;    // h, u0, v0, u1
layout(location = 2) in vec2 aVa;     // v1, alpha
out vec2 vUv;
out float vAlpha;
void main() {
  int vi = gl_VertexID;
  vec2 c = vi == 1 ? vec2(1.0, 0.0) : ((vi == 2 || vi == 4) ? vec2(1.0, 1.0) : (vi == 5 ? vec2(0.0, 1.0) : vec2(0.0, 0.0)));
  vec3 wp = vec3(aPosW.x + c.x * aPosW.w, aPosW.y - c.y * aHuv.x, aPosW.z);
  vUv = vec2(mix(aHuv.y, aHuv.w, c.x), mix(aHuv.z, aVa.x, c.y));
  vAlpha = aVa.y;
  vec4 clip = uViewProj * vec4(wp, 1.0);
  clip.z = clip.z * 2.0 - clip.w;
  gl_Position = clip;
}`

const FS_QUAD = `#version 300 es
precision highp float;
uniform sampler2D uAtlas;
in vec2 vUv;
in float vAlpha;
out vec4 fragColor;
void main() {
  vec4 t = texture(uAtlas, vUv);
  float a = t.a * vAlpha;
  if (a < 0.004) discard;
  fragColor = vec4(t.rgb, a);
}`

function compile(gl, type, src) {
  const s = gl.createShader(type)
  gl.shaderSource(s, src)
  gl.compileShader(s)
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'Shader error')
  return s
}

function link(gl, vs, fs) {
  const p = gl.createProgram()
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs))
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs))
  gl.linkProgram(p)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'Link error')
  return p
}

export function createVoxelGLRenderer(canvas, { width = 1, height = 1, antialias = false } = {}) {
  const gl = canvas.getContext('webgl2', { antialias, alpha: true, premultipliedAlpha: true, depth: true, stencil: false, preserveDrawingBuffer: true })
  if (!gl) throw new Error('WebGL2 unavailable')
  let bufW = Math.max(1, width | 0), bufH = Math.max(1, height | 0)
  canvas.width = bufW; canvas.height = bufH

  const skyProg = link(gl, VS_SKY, FS_SKY)
  const boxProg = link(gl, VS_BOX, FS_BOX)
  const quadProg = link(gl, VS_QUAD, FS_QUAD)

  const skyU = { tex: gl.getUniformLocation(skyProg, 'uSkyTex') }
  const boxU = {
    vp: gl.getUniformLocation(boxProg, 'uViewProj'),
    cam: gl.getUniformLocation(boxProg, 'uCamPos'),
    ldir: gl.getUniformLocation(boxProg, 'uLightDir'),
    scr: gl.getUniformLocation(boxProg, 'uScreenSize'),
    sky: gl.getUniformLocation(boxProg, 'uSkyTex'),
  }
  const quadU = {
    vp: gl.getUniformLocation(quadProg, 'uViewProj'),
    atlas: gl.getUniformLocation(quadProg, 'uAtlas'),
  }

  const skyVao = gl.createVertexArray()
  const skyTex = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, skyTex)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 2, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(16))

  const boxLayers = new Map()
  const quadLayers = new Map()
  let lastU = null, drawCount = 0

  function setBoxLayer(name, u32Data, count = (u32Data?.length ?? 0) >>> 2) {
    let layer = boxLayers.get(name)
    if (!count || !u32Data?.length) { if (layer) layer.count = 0; return }
    if (!layer) {
      const vao = gl.createVertexArray(), buf = gl.createBuffer()
      gl.bindVertexArray(vao)
      gl.bindBuffer(gl.ARRAY_BUFFER, buf)
      gl.enableVertexAttribArray(0)
      gl.vertexAttribIPointer(0, 4, gl.UNSIGNED_INT, 16, 0)
      gl.vertexAttribDivisor(0, 1)
      gl.bindVertexArray(null)
      layer = { vao, buf, count: 0, capBytes: 0 }
      boxLayers.set(name, layer)
    }
    const byteLen = count * 16
    gl.bindBuffer(gl.ARRAY_BUFFER, layer.buf)
    if (layer.capBytes < byteLen) {
      gl.bufferData(gl.ARRAY_BUFFER, u32Data.subarray(0, count * BOX_STRIDE_U32), gl.DYNAMIC_DRAW)
      layer.capBytes = byteLen
    } else {
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, u32Data.subarray(0, count * BOX_STRIDE_U32))
    }
    layer.count = count
  }

  function updateBoxSlice(name, u32Data, startBox, boxCount) {
    const layer = boxLayers.get(name)
    if (!layer || boxCount <= 0) return
    gl.bindBuffer(gl.ARRAY_BUFFER, layer.buf)
    gl.bufferSubData(gl.ARRAY_BUFFER, startBox * 16, u32Data.subarray(startBox * BOX_STRIDE_U32, (startBox + boxCount) * BOX_STRIDE_U32))
  }

  function setBoxCount(name, count) { const l = boxLayers.get(name); if (l) l.count = count }
  function removeBoxLayer(name) {
    const l = boxLayers.get(name); if (!l) return
    gl.deleteBuffer(l.buf); gl.deleteVertexArray(l.vao); boxLayers.delete(name)
  }

  function setQuadAtlas(name, rgba, w, h, { mipmaps = false, linear = false } = {}) {
    let layer = quadLayers.get(name)
    if (!layer) {
      const vao = gl.createVertexArray(), buf = gl.createBuffer(), tex = gl.createTexture()
      gl.bindVertexArray(vao)
      gl.bindBuffer(gl.ARRAY_BUFFER, buf)
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 40, 0); gl.vertexAttribDivisor(0, 1)
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 40, 16); gl.vertexAttribDivisor(1, 1)
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 40, 32); gl.vertexAttribDivisor(2, 1)
      gl.bindVertexArray(null)
      layer = { vao, buf, tex, count: 0, capBytes: 0 }
      quadLayers.set(name, layer)
    }
    gl.bindTexture(gl.TEXTURE_2D, layer.tex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, linear ? gl.LINEAR : gl.NEAREST)
    if (mipmaps) { gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR) }
    else gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, linear ? gl.LINEAR : gl.NEAREST)
  }

  function setQuadData(name, f32Data, count = (f32Data?.length ?? 0) / QUAD_STRIDE_F32) {
    const layer = quadLayers.get(name)
    if (!layer) return
    if (!count || !f32Data?.length) { layer.count = 0; return }
    const byteLen = count * 40
    gl.bindBuffer(gl.ARRAY_BUFFER, layer.buf)
    if (layer.capBytes < byteLen) {
      gl.bufferData(gl.ARRAY_BUFFER, f32Data.subarray(0, count * QUAD_STRIDE_F32), gl.DYNAMIC_DRAW)
      layer.capBytes = byteLen
    } else gl.bufferSubData(gl.ARRAY_BUFFER, 0, f32Data.subarray(0, count * QUAD_STRIDE_F32))
    layer.count = count
  }

  function shareQuadAtlas(name, sourceName) {
    const src = quadLayers.get(sourceName)
    if (!src) return
    let layer = quadLayers.get(name)
    if (!layer) {
      const vao = gl.createVertexArray(), buf = gl.createBuffer()
      gl.bindVertexArray(vao)
      gl.bindBuffer(gl.ARRAY_BUFFER, buf)
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 40, 0); gl.vertexAttribDivisor(0, 1)
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 40, 16); gl.vertexAttribDivisor(1, 1)
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 40, 32); gl.vertexAttribDivisor(2, 1)
      gl.bindVertexArray(null)
      layer = { vao, buf, tex: src.tex, count: 0, capBytes: 0, sharedTex: true }
      quadLayers.set(name, layer)
    } else {
      if (!layer.sharedTex) gl.deleteTexture(layer.tex)
      layer.tex = src.tex; layer.sharedTex = true
    }
  }

  function removeQuadLayer(name) {
    const l = quadLayers.get(name); if (!l) return
    if (!l.sharedTex) gl.deleteTexture(l.tex)
    gl.deleteBuffer(l.buf); gl.deleteVertexArray(l.vao); quadLayers.delete(name)
  }

  function setSkyPixels(rgba, w, h) {
    gl.bindTexture(gl.TEXTURE_2D, skyTex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
  }

  function setUniforms(u) { lastU = u }
  function resize(w, h) { bufW = Math.max(1, w | 0); bufH = Math.max(1, h | 0); canvas.width = bufW; canvas.height = bufH }

  function render() {
    if (!lastU) return
    let draws = 0
    gl.viewport(0, 0, bufW, bufH)
    gl.depthMask(true)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, skyTex)

    gl.disable(gl.DEPTH_TEST); gl.depthMask(false); gl.disable(gl.BLEND)
    gl.useProgram(skyProg); gl.uniform1i(skyU.tex, 0)
    gl.bindVertexArray(skyVao); gl.drawArrays(gl.TRIANGLES, 0, 3); draws++

    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS); gl.depthMask(true)
    gl.useProgram(boxProg)
    gl.uniformMatrix4fv(boxU.vp, false, lastU.viewProj)
    gl.uniform4f(boxU.cam, lastU.camPos[0], lastU.camPos[1], lastU.camPos[2], lastU.middleX)
    gl.uniform3f(boxU.ldir, lastU.lightDir[0], lastU.lightDir[1], lastU.lightDir[2])
    gl.uniform2f(boxU.scr, bufW, bufH)
    gl.uniform1i(boxU.sky, 0)
    for (const l of boxLayers.values()) {
      if (!l.count) continue
      gl.bindVertexArray(l.vao)
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 18, l.count)
      draws++
    }

    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.depthFunc(gl.LEQUAL); gl.depthMask(false)
    gl.useProgram(quadProg)
    gl.uniformMatrix4fv(quadU.vp, false, lastU.viewProj)
    gl.uniform1i(quadU.atlas, 0)
    for (const name of ['veils', 'labels', 'labelsDyn']) {
      const l = quadLayers.get(name)
      if (!l?.count) continue
      gl.bindTexture(gl.TEXTURE_2D, l.tex)
      gl.bindVertexArray(l.vao)
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, l.count)
      draws++
    }
    drawCount = draws
  }

  function invalidateShadow() {}
  function getStats() {
    let boxCount = 0, boxBytes = 0
    for (const l of boxLayers.values()) { boxCount += l.count; boxBytes += l.capBytes }
    return { backend: 'WebGL2', bufW, bufH, sampleCount: 1, shadowSize: 0, drawCalls: drawCount, boxCount, boxBytes }
  }
  function dispose() {
    gl.deleteTexture(skyTex); gl.deleteVertexArray(skyVao)
    for (const name of [...boxLayers.keys()]) removeBoxLayer(name)
    for (const name of [...quadLayers.keys()]) removeQuadLayer(name)
    gl.deleteProgram(skyProg); gl.deleteProgram(boxProg); gl.deleteProgram(quadProg)
  }

  return {
    setBoxLayer, updateBoxSlice, setBoxCount, removeBoxLayer,
    setQuadAtlas, shareQuadAtlas, setQuadData, removeQuadLayer,
    setSkyPixels, setUniforms, resize, render, invalidateShadow, getStats, dispose,
  }
}
