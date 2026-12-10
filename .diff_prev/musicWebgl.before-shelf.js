
import * as THREE from '../../vendor/three.module.min.js';

/**
 * her.blue 风格的程序化唱片场景：透明 CD 盒 + 旋转黑胶 + 镭射背片 + 开盖动画。
 * 纯视觉动画，不接入 AnalyserNode，不读取音频数据（v1 不做频谱）。
 */

const VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FRAG = `
precision mediump float;
uniform float uTime;
uniform vec3 uColorA;
uniform vec3 uColorB;
varying vec2 vUv;
void main() {
  vec2 p = vUv - 0.5;
  float bands = sin((p.x * 7.0 + p.y * 4.0 + uTime * 0.35) * 3.14159);
  float shimmer = sin((length(p) * 16.0 - uTime * 0.6) * 3.14159);
  float mixVal = clamp(0.5 + 0.5 * bands * 0.7 + 0.25 * shimmer, 0.0, 1.0);
  vec3 color = mix(uColorA, uColorB, mixVal);
  float vignette = smoothstep(0.85, 0.25, length(p));
  gl_FragColor = vec4(color, 0.55 * vignette);
}
`;

function prefersReducedMotion() {
  return typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** 生成无封面时的占位纹理（纸色底 + ♪）。 */
function makePlaceholderTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createLinearGradient(0, 0, 512, 512);
  gradient.addColorStop(0, '#EAE3D5');
  gradient.addColorStop(1, '#C9A88F');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 512, 512);
  ctx.strokeStyle = 'rgba(156,111,92,.4)';
  ctx.lineWidth = 3;
  ctx.strokeRect(24, 24, 464, 464);
  ctx.fillStyle = '#9C6F5C';
  ctx.font = '220px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('♪', 256, 268);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * 在容器内创建 CD 场景。
 * @param {HTMLElement} container 舞台容器
 * @param {string} coverUrl 本地封面路径（可为空）
 * @returns {{dispose: Function}} 必须调用 dispose() 释放 WebGL 资源
 */
export function createCdScene(container, coverUrl) {
  const host = container || document.body;
  const reduced = prefersReducedMotion();

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
  camera.position.set(0, 0.5, 7.2);
  camera.lookAt(0, 0, 0);

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.setClearColor(0x000000, 0);
  host.appendChild(renderer.domElement);

  scene.add(new THREE.AmbientLight(0xffffff, 0.85));
  const keyLight = new THREE.DirectionalLight(0xfff2e2, 1.15);
  keyLight.position.set(3, 5, 6);
  scene.add(keyLight);
  const rimLight = new THREE.PointLight(0xd9bef, 0.9);
  rimLight.position.set(-4, -2, 3);
  scene.add(rimLight);

  // 整体缓慢摇摆的 CD 组。
  const cdGroup = new THREE.Group();
  scene.add(cdGroup);

  // ① 透明 CD 盒（半透明物理材质）。
  const caseGeo = new THREE.BoxGeometry(4.2, 4.2, 0.52);
  const caseMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    metalness: 0.08,
    roughness: 0.08,
    transmission: 0.82,
    thickness: 0.6,
    transparent: true,
    opacity: 0.34,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const caseMesh = new THREE.Mesh(caseGeo, caseMat);
  cdGroup.add(caseMesh);

  // ② 镭射背片（程序化 ShaderMaterial，随时间流光）。
  const laserUniforms = {
    uTime: { value: 0 },
    uColorA: { value: new THREE.Color(0x2b3f6b) },
    uColorB: { value: new THREE.Color(0xb98a76) }
  };
  const laserGeo = new THREE.PlaneGeometry(3.96, 3.96);
  const laserMat = new THREE.ShaderMaterial({
    uniforms: laserUniforms,
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  const laserMesh = new THREE.Mesh(laserGeo, laserMat);
  laserMesh.position.z = -0.22;
  cdGroup.add(laserMesh);

  // ③ 黑胶唱片：盘面 + 纹路 + 标签 + 中心孔。
  const vinyl = new THREE.Group();
  const discGeo = new THREE.CylinderGeometry(1.72, 1.72, 0.06, 96);
  const discMat = new THREE.MeshStandardMaterial({
    color: 0x111015, metalness: 0.28, roughness: 0.38
  });
  const disc = new THREE.Mesh(discGeo, discMat);
  disc.rotation.x = Math.PI / 2;
  vinyl.add(disc);

  for (let r = 0.66; r < 1.66; r += 0.09) {
    const grooveGeo = new THREE.RingGeometry(r, r + 0.008, 96);
    const grooveMat = new THREE.MeshBasicMaterial({
      color: 0x4a4652, transparent: true, opacity: 0.45, side: THREE.DoubleSide
    });
    const groove = new THREE.Mesh(grooveGeo, grooveMat);
    groove.position.z = 0.035;
    vinyl.add(groove);
  }
  const labelGeo = new THREE.CircleGeometry(0.52, 64);
  const labelMat = new THREE.MeshBasicMaterial({ color: 0xb98a76, side: THREE.DoubleSide });
  const label = new THREE.Mesh(labelGeo, labelMat);
  label.position.z = 0.04;
  vinyl.add(label);
  const holeGeo = new THREE.CircleGeometry(0.045, 24);
  const holeMat = new THREE.MeshBasicMaterial({ color: 0x14100e, side: THREE.DoubleSide });
  const hole = new THREE.Mesh(holeGeo, holeMat);
  hole.position.z = 0.045;
  vinyl.add(hole);
  vinyl.position.z = 0.16;
  cdGroup.add(vinyl);

  // ④ 封面纹理：远端封面是本地路径；加载失败时回退占位纹理。
  const coverTexture = coverUrl ? new THREE.TextureLoader().load(coverUrl, undefined, undefined, () => {}) : null;
  if (coverTexture) coverTexture.colorSpace = THREE.SRGBColorSpace;
  const placeholderTexture = coverTexture ? null : makePlaceholderTexture();
  const activeTexture = coverTexture || placeholderTexture;

  const coverMat = new THREE.MeshBasicMaterial({
    map: activeTexture, transparent: true, opacity: 0.96, side: THREE.DoubleSide
  });
  const coverGeo = new THREE.PlaneGeometry(4, 4);
  const lid = new THREE.Group();
  lid.position.set(-2.08, 0, 0.34);
  const coverMesh = new THREE.Mesh(coverGeo, coverMat);
  coverMesh.position.set(2.08, 0, 0);
  lid.add(coverMesh);
  cdGroup.add(lid);

  // 开盖动画：0 → -0.95 rad，reduced-motion 时直接停在终态。
  if (reduced) lid.rotation.y = -0.95;

  let raf = 0;
  let disposed = false;
  let start = 0;

  function resize() {
    if (disposed) return;
    const width = Math.max(1, host.clientWidth || 480);
    const height = Math.max(1, host.clientHeight || 480);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    if (reduced) renderer.render(scene, camera);
  }
  window.addEventListener('resize', resize);
  resize();

  function animate(timestamp) {
    if (disposed) return;
    if (!start) start = timestamp;
    const elapsed = (timestamp - start) / 1000;
    laserUniforms.uTime.value = elapsed;
    if (!reduced) {
      vinyl.rotation.z = elapsed * 0.9;
      cdGroup.rotation.y = Math.sin(elapsed * 0.35) * 0.22 - 0.12;
      lid.rotation.y = -0.95 * Math.min(1, elapsed / 1.1);
    }
    renderer.render(scene, camera);
    raf = window.requestAnimationFrame(animate);
  }
  if (reduced) {
    renderer.render(scene, camera);
  } else {
    raf = window.requestAnimationFrame(animate);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    window.cancelAnimationFrame(raf);
    window.removeEventListener('resize', resize);

    scene.traverse((object) => {
      if (!object || !object.isMesh) return;
      if (object.geometry && typeof object.geometry.dispose === 'function') object.geometry.dispose();
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      materials.forEach((material) => {
        if (!material || typeof material.dispose !== 'function') return;
        const map = material.map;
        if (map && typeof map.dispose === 'function') map.dispose();
        material.dispose();
      });
    });
    renderer.dispose();
    if (typeof renderer.forceContextLoss === 'function') renderer.forceContextLoss();
    if (renderer.domElement && renderer.domElement.parentNode) {
      renderer.domElement.parentNode.removeChild(renderer.domElement);
    }
  }

  return { dispose };
}

export default { createCdScene };
