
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
uniform vec3 uColorC;
uniform vec3 uColorD;
varying vec2 vUv;
void main() {
  vec2 p = vUv - 0.5;
  float r = length(p);
  float a = atan(p.y, p.x);

  // 低调的金属镭射：主色是银白冷灰，虹彩只作为「隐约流动的高光」叠加，
  // 而非大面积荧光色。真实 CD 盒背片应是克制、通透的银蓝质感。
  float wave = 0.0;
  wave += sin(a * 2.0 + r * 7.0 + uTime * 0.6) * 0.18;
  wave += sin(a * 4.0 - r * 11.0 - uTime * 0.9) * 0.14;
  wave += sin(r * 18.0 + uTime * 0.35) * 0.12;
  float irid = clamp(0.5 + 0.5 * wave, 0.0, 1.0);

  // 基底银灰冷色（淡蓝 → 淡银），虹彩只在局部轻微着色。
  vec3 base = mix(uColorA, uColorB, r * 1.3);
  // 虹彩色相只做低饱和点缀（淡青 → 淡紫），权重压到 0.18，避免绿紫突兀。
  vec3 iridColor = mix(uColorC, uColorD, irid);
  vec3 color = mix(base, iridColor, 0.18);

  // 中心亮斑 + 边缘渐暗，模拟背片对顶部光源的柔和反射。
  float glow = 0.5 + 0.5 * smoothstep(0.5, 0.0, r);
  float edge = smoothstep(0.5, 0.1, r);
  color *= (0.78 + 0.22 * glow);

  // 细密同心圆环（镭射的衍射纹理），幅度压低，仅作细微纹理。
  float rings = 0.94 + 0.06 * sin(r * 55.0 - uTime * 0.25);
  color *= rings;

  gl_FragColor = vec4(color, (0.5 + 0.3 * glow) * edge);
}
`;

function prefersReducedMotion() {
  return typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** 判断数值是否收敛，用于跳过已经静止的盒子的逐帧 lerp。 */
function near(a, b) {
  return Math.abs(a - b) < 0.0015;
}

/**
 * 生成 studio 环境贴图（PMREM）：用 6 块发光平面拼一个虚拟摄影棚，
 * 再经 PMREMGenerator 烘焙成环境贴图。这是透明塑料与黑胶产生真实柔和
 * 反射的关键（her.blue 的核心做法）；缺了它塑料看起来发灰发糊。
 */
let _envTexture = null;
function makeStudioEnvironment(renderer) {
  if (_envTexture) return _envTexture;
  try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x03060f);
    const addPanel = (hex, intensity, w, h, pos, lookAt) => {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(hex).multiplyScalar(intensity), side: THREE.DoubleSide
      });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
      mesh.position.set(...pos);
      mesh.lookAt(...lookAt);
      envScene.add(mesh);
    };
    addPanel('#f6f9ff', 4.6, 16, 4.5, [0, 11, 5], [0, 0, 0]);
    addPanel('#7aa2ff', 4.0, 3.6, 14, [-12, 3, 6], [0, 0, 0]);
    addPanel('#eef4ff', 3.5, 4, 12, [13, 2, 7], [0, 0, 0]);
    addPanel('#ffffff', 2.4, 14, 2.2, [0, 6.5, 13], [0, 0, 0]);
    addPanel('#9dbbff', 3.6, 14, 3.5, [0, 5, -13], [0, 0, 0]);
    addPanel('#1e3aff', 1.5, 14, 5, [0, -10, 6], [0, 0, 0]);
    const rt = pmrem.fromScene(envScene, 0.025);
    _envTexture = rt.texture;
    pmrem.dispose();
    envScene.traverse((o) => {
      if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); }
    });
    return _envTexture;
  } catch (err) {
    return null;
  }
}

/**
 * 把每盒 12 条 RingGeometry 的黑胶纹路合成一张透明 canvas 纹理。
 * 为什么：独立 Ring mesh 每盒多 12 次 draw call，12 盒就是 144 次；
 * 合成贴图后只剩 1 次，纹路仍随唱片一起旋转，观感不变。
 */
function makeGrooveTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 512, 512);
  // 先铺一层径向渐变底色，让盘面从中心到边缘有真实黑胶的明暗起伏，
  // 而非单一死黑，这样旋转时能看出纹路层次。
  const base = ctx.createRadialGradient(256, 256, 30, 256, 256, 256);
  base.addColorStop(0, 'rgba(40,38,46,0.55)');
  base.addColorStop(0.55, 'rgba(22,21,27,0.5)');
  base.addColorStop(1, 'rgba(10,10,14,0.62)');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 512, 512);
  // 同心纹路：粗细随机微变，模拟压制纹的深浅不一。
  for (let r = 0.66; r < 1.66; r += 0.085) {
    const shade = 0.28 + Math.random() * 0.3;
    ctx.strokeStyle = `rgba(120,112,132,${shade})`;
    ctx.lineWidth = 0.8 + Math.random() * 0.9;
    ctx.beginPath();
    ctx.arc(256, 256, (r / 1.66) * 256, 0, Math.PI * 2);
    ctx.stroke();
  }
  // 高光弧带：黑胶在强光下会有一道扇形反光，画成两条斜向亮纹。
  ctx.strokeStyle = 'rgba(200,205,225,0.18)';
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.arc(256, 256, 180, -0.6, 0.7);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.10)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(256, 256, 210, -0.45, 0.55);
  ctx.stroke();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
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

  // 透明塑料盒边缘对锯齿极敏感：开启 4x MSAA + 限制 pixelRatio 1.5，
  // 在清晰度与性能之间取平衡；透明叠加发糊的一大主因就是缺抗锯齿。
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.setClearColor(0x000000, 0);
  host.appendChild(renderer.domElement);

  // 光照体系（对齐 her.blue）：studio 环境贴图 + 淡蓝环境光 + 白主光 + 冷蓝边缘光 + 补光。
  const envTexture = makeStudioEnvironment(renderer);
  if (envTexture) scene.environment = envTexture;
  scene.add(new THREE.AmbientLight(0xdbf3ff, 0.48));
  const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
  keyLight.position.set(3.5, 6.5, 5.5);
  scene.add(keyLight);
  const rimLight = new THREE.PointLight(0x88b0bf, 2);
  rimLight.position.set(-6, 2.4, 3.2);
  scene.add(rimLight);
  const fillLight = new THREE.PointLight(0xdbf0f6, 1.5);
  fillLight.position.set(2.5, 3, -6.5);
  scene.add(fillLight);

  // 整体缓慢摇摆的 CD 组。
  const cdGroup = new THREE.Group();
  scene.add(cdGroup);

  // ① 透明 CD 盒：拆成「背板 + 书脊 + 前盖」三件套，还原真实铰链开合。
  // 为什么不用 transmission：透射材质会让 Three.js 每帧额外渲染一遍场景，
  // 半透明塑料观感用透明 physical 材质 + clearcoat 清漆高光即可近似。
  // 塑料厚度收到 0.22，观感纤薄挺括，贴近真实 CD 盒比例。
  const caseDepth = 0.22;
  const shellGeo = new THREE.BoxGeometry(4.2, 4.2, caseDepth);
  const caseMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    metalness: 0.02,
    roughness: 0.05,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    transparent: true,
    opacity: 0.14,
    side: THREE.DoubleSide,
    depthWrite: false,
    envMapIntensity: 2.0
  });
  // 背板（盒体后半）：合盖时是唱片背后的透明壳。
  const backMesh = new THREE.Mesh(shellGeo, caseMat);
  backMesh.position.z = -caseDepth * 0.5 + 0.06;
  cdGroup.add(backMesh);
  // 前盖透明塑料片不单独挂在场景里，而是随 cover 一起挂到 lid 铰链组上，
  // 开盖时"塑料盖+纸封"整体翻出，与 createShelfScene 的铰链结构保持一致。

  // ② 镭射背片（程序化 ShaderMaterial，低调银蓝金属质感，虹彩只作点缀）。
  const laserUniforms = {
    uTime: { value: 0 },
    uColorA: { value: new THREE.Color(0x9fb4d8) },
    uColorB: { value: new THREE.Color(0xd8dee9) },
    uColorC: { value: new THREE.Color(0xa8d8dc) },
    uColorD: { value: new THREE.Color(0xb8a8d4) }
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
  laserMesh.position.z = -0.14;
  cdGroup.add(laserMesh);

  // ③ 黑胶唱片：盘面 + 纹路 + 标签 + 中心孔。
  const vinyl = new THREE.Group();
  const discGeo = new THREE.CylinderGeometry(1.72, 1.72, 0.06, 96);
  const discMat = new THREE.MeshStandardMaterial({
    color: 0x0d0f1b, metalness: 0.12, roughness: 0.24, envMapIntensity: 1.5
  });
  const disc = new THREE.Mesh(discGeo, discMat);
  disc.rotation.x = Math.PI / 2;
  vinyl.add(disc);

  // 纹路改为单次 draw call 的程序化贴图，细节见 makeGrooveTexture。
  const grooveGeo = new THREE.CircleGeometry(1.66, 96);
  const grooveMat = new THREE.MeshBasicMaterial({
    map: makeGrooveTexture(), transparent: true, side: THREE.DoubleSide, depthWrite: false
  });
  const groove = new THREE.Mesh(grooveGeo, grooveMat);
  groove.position.z = 0.035;
  vinyl.add(groove);
  const labelGeo = new THREE.CircleGeometry(0.52, 64);
  const labelMat = new THREE.MeshStandardMaterial({ color: 0xb98a76, roughness: 0.5, metalness: 0.1 });
  const label = new THREE.Mesh(labelGeo, labelMat);
  label.position.z = 0.04;
  vinyl.add(label);
  const holeGeo = new THREE.CircleGeometry(0.045, 24);
  const holeMat = new THREE.MeshBasicMaterial({ color: 0x14100e, side: THREE.DoubleSide });
  const hole = new THREE.Mesh(holeGeo, holeMat);
  hole.position.z = 0.045;
  vinyl.add(hole);
  // 黑胶盘 z 收到 0.06，嵌进盒内凹槽，不再凸出前缘。
  vinyl.position.z = 0.06;
  cdGroup.add(vinyl);

  // ④ 封面纹理：远端封面是本地路径；加载失败时回退占位纹理。
  const coverTexture = coverUrl ? new THREE.TextureLoader().load(coverUrl, undefined, undefined, () => {}) : null;
  if (coverTexture) coverTexture.colorSpace = THREE.SRGBColorSpace;
  const placeholderTexture = coverTexture ? null : makePlaceholderTexture();
  const activeTexture = coverTexture || placeholderTexture;

  const coverMat = new THREE.MeshStandardMaterial({
    map: activeTexture, metalness: 0.05, roughness: 0.35,
    transparent: true, opacity: 0.96, side: THREE.DoubleSide
  });
  const coverGeo = new THREE.PlaneGeometry(4, 4);
  const lid = new THREE.Group();
  // 铰链轴设在盒体左边缘（书脊），盖子绕此轴开合，物理上更真实。
  lid.position.set(-2.08, 0, caseDepth * 0.5 + 0.06);
  // 前盖透明塑料片：与封面一起随 lid 翻转。
  const lidShellGeo = new THREE.BoxGeometry(4.2, 4.2, caseDepth * 0.35);
  const lidShellMesh = new THREE.Mesh(lidShellGeo, caseMat);
  lidShellMesh.position.set(2.08, 0, 0);
  lid.add(lidShellMesh);
  const coverMesh = new THREE.Mesh(coverGeo, coverMat);
  coverMesh.position.set(2.08, 0, caseDepth * 0.3 + 0.015);
  lid.add(coverMesh);
  cdGroup.add(lid);

  // 氛围光晕粒子：暖冷双色漂移光点，衬托舞台纵深。
  const bokehUniforms = {
    uTime: { value: 0 },
    uColorA: { value: new THREE.Color(0x4f7cff) },
    uColorB: { value: new THREE.Color(0xffb27a) }
  };
  const bokehGeo = new THREE.BufferGeometry();
  {
    const COUNT = 70;
    const positions = new Float32Array(COUNT * 3);
    const sizes = new Float32Array(COUNT);
    const seeds = new Float32Array(COUNT);
    for (let i = 0; i < COUNT; i += 1) {
      positions[i * 3 + 0] = (Math.random() - 0.5) * 22;
      positions[i * 3 + 1] = (Math.random() - 0.5) * 13;
      positions[i * 3 + 2] = -2 - Math.random() * 7;
      sizes[i] = 0.06 + Math.random() * 0.45;
      seeds[i] = Math.random() * 6.283;
    }
    bokehGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    bokehGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    bokehGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
  }
  const BOKEH_VERT = `
attribute float aSize;
attribute float aSeed;
uniform float uTime;
varying float vAlpha;
varying float vMix;
void main() {
  vec3 p = position;
  p.x += sin(uTime * 0.12 + aSeed) * 0.6;
  p.y += cos(uTime * 0.1 + aSeed * 1.7) * 0.4;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float dist = -mv.z;
  gl_PointSize = aSize * (60.0 / max(dist, 0.5));
  vAlpha = smoothstep(6.0, 0.0, dist) * (0.35 + 0.4 * sin(uTime * 0.5 + aSeed * 3.0));
  vMix = 0.5 + 0.5 * sin(aSeed);
  gl_Position = projectionMatrix * mv;
}
`;
  const BOKEH_FRAG = `
precision mediump float;
uniform vec3 uColorA;
uniform vec3 uColorB;
varying float vAlpha;
varying float vMix;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  float glow = smoothstep(0.5, 0.0, d);
  vec3 col = mix(uColorA, uColorB, vMix);
  gl_FragColor = vec4(col, glow * glow * vAlpha);
}
`;
  const bokehMat = new THREE.ShaderMaterial({
    uniforms: bokehUniforms,
    vertexShader: BOKEH_VERT,
    fragmentShader: BOKEH_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending
  });
  scene.add(new THREE.Points(bokehGeo, bokehMat));

  // 开盖动画：0 → -0.95 rad，reduced-motion 时直接停在终态。
  if (reduced) lid.rotation.y = -0.95;

  let raf = 0;
  let disposed = false;
  let start = 0;
  // 开盖用缓动进度（0→1），由 cubic ease-out 驱动，避免生硬的匀速翻转。
  let openProgress = 0;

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
      bokehUniforms.uTime.value = elapsed;
      // 开盖进度按 ease-out cubic 逼近 1，翻盖快起慢收，更像真实的塑料盖阻尼。
      openProgress = Math.min(1, elapsed / 1.2);
      const eased = 1 - Math.pow(1 - openProgress, 3);
      lid.rotation.y = -0.95 * eased;
      // 盖打开时黑胶轻微上浮，模拟取出/展示唱片的仪式感。
      vinyl.position.z = 0.06 + eased * 0.06;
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
      if (!object) return;
      if (object.isMesh || object.isPoints || object.isLine) {
        if (object.geometry && typeof object.geometry.dispose === 'function') object.geometry.dispose();
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        materials.forEach((material) => {
          if (!material || typeof material.dispose !== 'function') return;
          const map = material.map;
          if (map && typeof map.dispose === 'function') map.dispose();
          material.dispose();
        });
      }
    });
    renderer.dispose();
    if (typeof renderer.forceContextLoss === 'function') renderer.forceContextLoss();
    if (renderer.domElement && renderer.domElement.parentNode) {
      renderer.domElement.parentNode.removeChild(renderer.domElement);
    }
  }

  return { dispose };
}

const COVER_PREFIX = '/uploads/music/covers/';

/** 与播放器同一套封面白名单：场景里绝不加载外链图片。 */
function safeCoverSrc(track) {
  const raw = String((track && track.cover) || '');
  if (raw.indexOf(COVER_PREFIX) !== 0) return '';
  const rest = raw.slice(COVER_PREFIX.length);
  return /^[a-f0-9]{40}\.jpg$/.test(rest) ? raw : '';
}

/**
 * her.blue 风格的全屏唱片架：一个场景 + 固定盒池，滑动时只重绑窗口内的盒子与封面纹理。
 *
 * 为什么用盒池而不是每首歌建一个 Group：歌单可以有上百首，一次性建几百个带
 * 96 段圆柱和透明材质的盒子会拖垮首帧；池化后显存占用恒定，滑动只换贴图。
 *
 * @param {HTMLElement} container 舞台容器
 * @param {Array} tracks 完整歌单
 * @param {number} startIndex 初始居中曲目
 * @param {Object} control musicPlayer 导出的 getPlayerControl()
 * @returns {{dispose: Function, showShelf: Function, focusTrack: Function, setPlaying: Function, scrollBy: Function}}
 */
export function createShelfScene(container, tracks, startIndex, control) {
  const host = container || document.body;
  const reduced = prefersReducedMotion();
  const list = Array.isArray(tracks) ? tracks : [];
  const total = list.length;
  // 为何上限 12：左右各 6 个槽位已经覆盖宽屏可见范围，再多也只是白白增加 draw call。
  const POOL = Math.max(1, Math.min(total || 1, 12));
  const HALF = Math.floor(POOL / 2);
  // 布局间距不再用固定 GAP：改为 her.blue 的幂函数扇形公式（见 layout() 内 K 系数）。

  const scene = new THREE.Scene();
  // fov 收窄到 38°：窄视角 + 近距产生「聚焦主体、透视收敛」的精致感，
  // 是 her.blue 那种立体唱片架的关键来源（她的相机正是 fov38 / z≈4.35）。
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 200);
  camera.position.set(0, 0.5, 12.8);
  camera.lookAt(0, -0.1, -0.8);

  // 透明塑料盒边缘对锯齿极敏感：开启 4x MSAA + 限制 pixelRatio 1.5，
  // 在清晰度与性能之间取平衡；透明叠加发糊的一大主因就是缺抗锯齿。
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.2;
  renderer.setClearColor(0x000000, 0);
  const canvas = renderer.domElement;
  canvas.className = 'music-shelf-canvas';
  host.appendChild(canvas);

  // 光照体系（对齐 her.blue）：studio 环境贴图提供塑料/黑胶的柔和反射基底，
  // 再叠淡蓝环境光 + 白主光 + 冷蓝边缘光 + 淡蓝补光，得到通透高级的质感。
  const envTexture = makeStudioEnvironment(renderer);
  if (envTexture) scene.environment = envTexture;
  scene.add(new THREE.AmbientLight(0xdbf3ff, 0.48));
  const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
  keyLight.position.set(3.5, 6.5, 5.5);
  scene.add(keyLight);
  const rimLight = new THREE.PointLight(0x88b0bf, 2);
  rimLight.position.set(-6, 2.4, 3.2);
  scene.add(rimLight);
  const fillLight = new THREE.PointLight(0xdbf0f6, 1.5);
  fillLight.position.set(2.5, 3, -6.5);
  scene.add(fillLight);

  // 所有盒子共享几何与静态材质；只有封面贴图是按曲目变化的，需要每盒独立材质。
  // 盒体厚度收到 0.22：透明塑料壳进一步减薄，贴近真实 CD 盒的纤薄比例；
  // 背板与前盖塑料片分开成铰链结构。
  const caseGeo = new THREE.BoxGeometry(4.2, 4.2, 0.22);
  // 半透明塑料观感改用 opacity + 低 roughness 高光；去掉 clearcoat 物理特性：
  // clearcoat 是 12 盒透明场景下最贵的材质开销，改用标准材质后每帧成本大降，
  // 透明塑料（对齐 her.blue）：clearcoat 清漆 + 高 envMapIntensity 反射环境贴图，
  // 低 opacity 让塑料通透不闷，是「高级感」的核心；环境贴图让反射有真实层次而非发灰。
  const caseMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff, metalness: 0.02, roughness: 0.05,
    clearcoat: 1.0, clearcoatRoughness: 0.04,
    transparent: true, opacity: 0.14,
    side: THREE.DoubleSide, depthWrite: false, envMapIntensity: 2.0
  });
  const laserUniforms = {
    uTime: { value: 0 },
    uColorA: { value: new THREE.Color(0x9fb4d8) },
    uColorB: { value: new THREE.Color(0xd8dee9) },
    uColorC: { value: new THREE.Color(0xa8d8dc) },
    uColorD: { value: new THREE.Color(0xb8a8d4) }
  };
  const laserGeo = new THREE.PlaneGeometry(3.96, 3.96);
  const laserMat = new THREE.ShaderMaterial({
    uniforms: laserUniforms, vertexShader: VERT, fragmentShader: FRAG,
    transparent: true, depthWrite: false, side: THREE.DoubleSide
  });
  const discGeo = new THREE.CylinderGeometry(1.72, 1.72, 0.06, 96);
  const discMat = new THREE.MeshStandardMaterial({ color: 0x0d0f1b, metalness: 0.12, roughness: 0.24, envMapIntensity: 1.5 });
  // 12 条 Ring mesh → 一张程序化纹理：每盒省 11 次 draw call，12 盒合计省 132 次。
  const grooveGeo = new THREE.CircleGeometry(1.66, 96);
  const grooveMat = new THREE.MeshBasicMaterial({
    map: makeGrooveTexture(), transparent: true, side: THREE.DoubleSide, depthWrite: false
  });
  const labelGeo = new THREE.CircleGeometry(0.52, 64);
  const labelMat = new THREE.MeshStandardMaterial({ color: 0xb98a76, roughness: 0.5, metalness: 0.1 });
  const centerGeo = new THREE.CircleGeometry(0.2, 48);
  const centerMat = new THREE.MeshStandardMaterial({ color: 0xc9c4cf, metalness: 0.35, roughness: 0.4 });
  const holeGeo = new THREE.CircleGeometry(0.045, 24);
  const holeMat = new THREE.MeshBasicMaterial({ color: 0x14100e, side: THREE.DoubleSide });
  const discCoverGeo = new THREE.CircleGeometry(1.62, 96);
  const coverGeo = new THREE.PlaneGeometry(4, 4);
  // 塑料盒的物理厚度统一收到 0.3：盒体、书脊、前盖都基于这一厚度，观感轻薄挺括。
  const CASE_DEPTH = 0.22;
  const spineGeo = new THREE.BoxGeometry(0.26, 4.2, CASE_DEPTH);
  const spineMat = new THREE.MeshStandardMaterial({ color: 0x8590a8, metalness: 0.5, roughness: 0.4 });
  // 前盖透明塑料片：与封面一起挂在 lid 上随盖翻转，开盖时是"塑料盖+纸封"整体翻开。
  // 厚度收到 CASE_DEPTH*0.35，前盖更薄更精致，不再显厚重。
  const lidShellGeo = new THREE.BoxGeometry(4.2, 4.2, CASE_DEPTH * 0.35);
  const hitGeo = new THREE.BoxGeometry(4.5, 4.5, 0.9);
  // 命中盒不写颜色也不写深度，仅用于 Raycaster；可见但完全透明，保证射线一定能命中。
  const hitMat = new THREE.MeshBasicMaterial({
    transparent: true, opacity: 0, depthWrite: false, colorWrite: false
  });

  const placeholder = makePlaceholderTexture();
  const textureCache = new Map();
  // 为什么提到 40：相邻 ±2 首预取后窗口内纹理更多，放宽上限避免来回滑动反复解码。
  const MAX_TEXTURES = 40;
  let cases = [];

  function applyTexture(item, texture) {
    item.coverMat.map = texture;
    item.coverMat.needsUpdate = true;
    item.discCoverMat.map = texture;
    item.discCoverMat.needsUpdate = true;
  }

  /** 封面纹理按路径缓存；加载失败时回退同一张占位纹理，不显示空白盘面。 */
  function getTexture(track) {
    const src = safeCoverSrc(track);
    if (!src) return placeholder;
    if (textureCache.has(src)) {
      const cached = textureCache.get(src);
      return cached.userData.failed ? placeholder : cached;
    }
    const texture = new THREE.TextureLoader().load(src, (loaded) => {
      // 图片解码完成：重新应用到所有绑定此封面的盒子，并置 needsUpdate，
      // 让 Three 把真正的图片字节上传到 GPU。若不在此显式重刷，材质 map 引用的
      // 还是加载完成前的空纹理（image 未就绪），封面就会一直显示占位/空白。
      loaded.userData.failed = false;
      cases.forEach((item) => {
        if (item.coverSrc === src) applyTexture(item, loaded);
      });
    }, undefined, () => {
      // 图片 404 时把缓存标记成坏图，并把当前正显示它的盒子切回占位。
      texture.userData.failed = true;
      cases.forEach((item) => { if (item.coverSrc === src) applyTexture(item, placeholder); });
    });
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.userData.failed = false;
    textureCache.set(src, texture);
    pruneTextureCache();
    return texture;
  }

  /**
   * 预取当前曲目前后各 2 首：滑动时封面已经解码完毕，避免手势过程中出现白盘。
   * 只调用 getTexture 本身（无递归），缓存命中时直接返回。
   */
  function prefetchNear(ti) {
    for (let d = -2; d <= 2; d += 1) {
      if (d === 0) continue;
      const j = ti + d;
      if (j >= 0 && j < total) getTexture(list[j]);
    }
  }

  /**
   * 软上限回收：Map 迭代顺序即插入顺序，优先淘汰最早且当前没有任何盒子绑定的纹理。
   * 为什么排除所有绑定（含隐藏盒）：回收后隐藏盒再滑回可见时不会因 trackIndex 未变
   * 而跳过重绑，继续引用已 dispose 的贴图。
   */
  function pruneTextureCache() {
    while (textureCache.size > MAX_TEXTURES) {
      let victim = null;
      for (const key of textureCache.keys()) {
        const inUse = cases.some((item) => item.coverSrc === key);
        if (!inUse) { victim = key; break; }
      }
      if (!victim) break; // 全在用时宁可暂时超限，也不释放正在显示的贴图。
      const texture = textureCache.get(victim);
      if (texture && typeof texture.dispose === 'function') texture.dispose();
      textureCache.delete(victim);
    }
  }

  function buildCase() {
    // 父 Group 专用于展开态的鼠标旋转：转 pivot 就是连盒带盖带盘整体转，
    // 不会覆写 layout() 写在 root 上的槽位位姿，也不会碰 vinyl 的播放自转。
    const pivot = new THREE.Group();
    scene.add(pivot);
    const root = new THREE.Group();
    pivot.add(root);

    const shell = new THREE.Mesh(caseGeo, caseMat);
    shell.position.z = -CASE_DEPTH * 0.5 + 0.06;
    root.add(shell);

    const laser = new THREE.Mesh(laserGeo, laserMat);
    laser.position.z = -0.14;
    root.add(laser);

    const spine = new THREE.Mesh(spineGeo, spineMat);
    spine.position.x = -2.08;
    root.add(spine);

    const vinyl = new THREE.Group();
    const disc = new THREE.Mesh(discGeo, discMat);
    disc.rotation.x = Math.PI / 2;
    vinyl.add(disc);
    const groove = new THREE.Mesh(grooveGeo, grooveMat);
    groove.position.z = 0.036;
    vinyl.add(groove);
    const discCoverMat = new THREE.MeshStandardMaterial({
      map: placeholder, metalness: 0.05, roughness: 0.35,
      transparent: true, opacity: 0.95, side: THREE.DoubleSide
    });
    const discCover = new THREE.Mesh(discCoverGeo, discCoverMat);
    discCover.position.z = 0.05;
    vinyl.add(discCover);
    const label = new THREE.Mesh(labelGeo, labelMat);
    label.position.z = 0.058;
    vinyl.add(label);
    const center = new THREE.Mesh(centerGeo, centerMat);
    center.position.z = 0.06;
    vinyl.add(center);
    const hole = new THREE.Mesh(holeGeo, holeMat);
    hole.position.z = 0.064;
    vinyl.add(hole);
    // 黑胶盘 z 收到 0.06：让唱片嵌进盒体凹槽内，不再凸出前缘，比例更真实。
    vinyl.position.z = 0.06;
    root.add(vinyl);

    // 盒盖绕左侧书脊旋转：0 是合上，-0.95 是参考图里的完全展开。
    // 结构：lid(铰链组) 里挂「前盖透明塑料片 + 封面纸」，开盖时二者一起翻出，
    // 露出背后的背板与黑胶，而非从完整厚壳里硬掰一块出来。
    const lid = new THREE.Group();
    lid.position.set(-2.08, 0, CASE_DEPTH * 0.5 + 0.06);
    const lidShell = new THREE.Mesh(lidShellGeo, caseMat);
    lidShell.position.set(2.08, 0, 0);
    lid.add(lidShell);
    const coverMat = new THREE.MeshStandardMaterial({
      map: placeholder, metalness: 0.05, roughness: 0.32,
      transparent: true, opacity: 0.96, side: THREE.DoubleSide
    });
    const cover = new THREE.Mesh(coverGeo, coverMat);
    cover.position.set(2.08, 0, CASE_DEPTH * 0.3 + 0.015);
    lid.add(cover);
    // 盖翻平后中心 hitMesh 盖不到盖面；补一个随盖一起翻的命中盒，
    // 这样即使只用射线判断，展开态的盖仍然可点/可拖。
    const lidHit = new THREE.Mesh(hitGeo, hitMat);
    lidHit.position.set(2.08, 0, 0);
    lidHit.userData.index = -1;
    lid.add(lidHit);
    root.add(lid);

    const hitMesh = new THREE.Mesh(hitGeo, hitMat);
    hitMesh.userData.index = -1;
    root.add(hitMesh);

    return {
      pivot, root, lid, cover, lidHit, vinyl, hitMesh, coverMat, discCoverMat,
      coverSrc: '', trackIndex: -1, visible: false, settled: false,
      targetPos: new THREE.Vector3(), targetRot: new THREE.Vector3(),
      scale: 1, lidAngle: -0.26, rebound: false
    };
  }

  function bindCase(item, ti) {
    if (ti < 0 || ti >= total || item.trackIndex === ti) return;
    // 换绑意味着"承载这首歌的物理 case"变了：曲目位置在数学上是连续的（pos = slot - offset），
    // 但同一个 case 要从旧槽位挪到相邻槽位，整整差一格。若继续 lerp，封面会从旧槽慢慢追到新槽，
    // 视觉上就是跨过半格时那首歌反向瞬移半格、再花几百毫秒追回来。打一次性吸附标记，
    // 让 layout 直接把这盒放到新目标，跳过缓动。
    item.rebound = true;
    item.trackIndex = ti;
    // 滑动落位后立即预取左右邻居，后续滑动只命中缓存不再触发同步纹理上传。
    prefetchNear(ti);
  }

  for (let i = 0; i < POOL; i += 1) cases.push(buildCase());

  // ⑤ 氛围层：背景光晕粒子 + 地面反射虚影。
  // 光晕粒子：稀疏的暖冷双色点，缓慢漂移，制造舞台纵深与景深呼吸感。
  const bokehUniforms = {
    uTime: { value: 0 },
    uColorA: { value: new THREE.Color(0x4f7cff) },
    uColorB: { value: new THREE.Color(0xffb27a) }
  };
  const bokehGeo = new THREE.BufferGeometry();
  {
    const COUNT = 90;
    const positions = new Float32Array(COUNT * 3);
    const sizes = new Float32Array(COUNT);
    const seeds = new Float32Array(COUNT);
    for (let i = 0; i < COUNT; i += 1) {
      positions[i * 3 + 0] = (Math.random() - 0.5) * 34;
      positions[i * 3 + 1] = (Math.random() - 0.5) * 16;
      positions[i * 3 + 2] = -2 - Math.random() * 8;
      sizes[i] = 0.06 + Math.random() * 0.5;
      seeds[i] = Math.random() * 6.283;
    }
    bokehGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    bokehGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    bokehGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
  }
  const BOKEH_VERT = `
attribute float aSize;
attribute float aSeed;
uniform float uTime;
varying float vAlpha;
varying float vMix;
void main() {
  vec3 p = position;
  p.x += sin(uTime * 0.12 + aSeed) * 0.7;
  p.y += cos(uTime * 0.1 + aSeed * 1.7) * 0.45;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float dist = -mv.z;
  gl_PointSize = aSize * (60.0 / max(dist, 0.5));
  vAlpha = smoothstep(6.0, 0.0, dist) * (0.35 + 0.4 * sin(uTime * 0.5 + aSeed * 3.0));
  vMix = 0.5 + 0.5 * sin(aSeed);
  gl_Position = projectionMatrix * mv;
}
`;
  const BOKEH_FRAG = `
precision mediump float;
uniform vec3 uColorA;
uniform vec3 uColorB;
varying float vAlpha;
varying float vMix;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  float glow = smoothstep(0.5, 0.0, d);
  vec3 col = mix(uColorA, uColorB, vMix);
  gl_FragColor = vec4(col, glow * glow * vAlpha);
}
`;
  const bokehMat = new THREE.ShaderMaterial({
    uniforms: bokehUniforms,
    vertexShader: BOKEH_VERT,
    fragmentShader: BOKEH_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending
  });
  const bokeh = new THREE.Points(bokehGeo, bokehMat);
  scene.add(bokeh);

  // 连续滚动位置（可含小数）：只有曲目绑定用整数 baseIndex，盒位本身连续平移。
  let scrollPos = Math.max(0, Math.min(total - 1, Number(startIndex) || 0));
  let wheelAccum = 0;
  let focusIndex = -1;
  let hoveredIndex = -1;
  let playing = false;
  let mode = 'shelf';
  let raf = 0;
  let disposed = false;
  let last = 0;
  let dragging = false;
  // 脏标记：只有交互改变目标位姿时才重算槽位，静止时不再每帧跑 12 次 layout。
  let layoutDirty = true;
  let animatingCases = true;
  // pointermove 只记录坐标，射线每帧至多一次；矩形与命中表缓存复用。
  let hoverPending = false;
  let hoverX = 0;
  let hoverY = 0;
  let canvasRect = null;
  let hitTargets = [];
  // 展开态的盒体旋转：拖动只写目标角，RAF 里平滑逼近。
  let focusPivot = null;
  let caseTargetY = 0;
  let caseTargetX = 0;
  let caseBaseY = 0;
  let caseBaseX = 0;
  let lastTap = 0;

  /**
   * 把"每帧固定比例"的 lerp 换成按 dt 归一化的阻尼系数：
   * 60Hz / 120Hz 屏幕手感一致；拖拽时用更大的 lambda 让盒子紧跟指针。
   */
  function easeFactor(lambda, dt) {
    return 1 - Math.exp(-lambda * dt);
  }

  /** 缓存射线用的画布矩形与可见命中表，避免每次 pointermove 都强制布局 + 新建数组。 */
  function refreshHitData() {
    canvasRect = canvas.getBoundingClientRect();
    const targets = [];
    cases.forEach((item) => {
      if (!item.visible) return;
      targets.push(item.hitMesh);
      // 展开态把盖上的命中盒也纳入射线，翻平的盖不会成为交互死角。
      if (mode === 'focus') targets.push(item.lidHit);
    });
    hitTargets = targets;
  }

  /** 重算槽位目标：位置由连续 scrollPos 决定，不再按整格吸附。 */
  function layout() {
    layoutDirty = false;
    animatingCases = true;
    // 绑定用最近的整数槽位，小数部分只影响位置：跨过 .5 时同一首歌换槽但坐标连续。
    const baseIndex = Math.round(scrollPos);
    const offset = scrollPos - baseIndex;
    for (let i = 0; i < cases.length; i += 1) {
      const item = cases[i];
      item.settled = false;
      // 粘性绑定：case 固定跟踪自己承载的歌（trackIndex），滚动时这首歌的连续位置
      // = trackIndex - scrollPos 随 scrollPos 平滑变化，中间盒不换绑、不跳变。
      // 只有这首歌滑出可见范围（|pos| 超过 HALF）才「回收」换绑到另一侧对应歌，
      // 换绑发生在屏幕外，用户看不到位置突跳。
      if (item.trackIndex === -1) item.trackIndex = baseIndex + (i - HALF);
      let bound = item.trackIndex - scrollPos;
      if (bound > HALF + 0.5) item.trackIndex -= POOL;
      else if (bound < -HALF - 0.5) item.trackIndex += POOL;
      const ti = item.trackIndex;
      if (ti < 0 || ti >= total) {
        item.visible = false;
        item.root.visible = false;
        continue;
      }
      bindCase(item, ti);
      // 命中索引每次 layout 都刷新：bindCase 在 trackIndex 未变时会早退（那是换绑去重），
      // 但 hitMesh.userData.index 必须始终指向当前承载的曲目，否则射线命中后 index=-1，
      // focusTrack 拿不到有效索引，点击盒子无法展开。
      item.hitMesh.userData.index = ti;
      item.lidHit.userData.index = ti;
      // 封面贴图同样不能依赖 bindCase：粘性绑定后 bindCase 只在真正换绑时才执行，
      // 但每个 case 每帧都要保证 coverMat.map 指向它当前承载曲目的封面。这里按
      // coverSrc 去重，只有曲目变化时才重新 getTexture + applyTexture，避免每帧上传。
      const track = list[ti];
      const src = safeCoverSrc(track);
      if (src !== item.coverSrc) {
        item.coverSrc = src;
        applyTexture(item, getTexture(track));
      }
      item.visible = true;
      item.root.visible = true;

      // 槽位偏移 = 绑定歌 - 中心歌；粘性 ti 使 slot 随 baseIndex 自动补偿，位置连续。
      const slot = ti - baseIndex;

      if (mode === 'focus' && ti === focusIndex) {
        // 选中盒开盖 180°：盖翻平到左侧，所以盒整体右移且缩回 1 倍，避免盖缘出画。
        item.targetPos.set(2.4, 0, 1.2);
        item.targetRot.set(0, 0, 0);
        item.scale = 1;
        item.lidAngle = -Math.PI;
      } else if (mode === 'focus') {
        const dir = slot <= 0 ? -1 : 1;
        item.targetPos.set(dir * 14, -0.5, -4);
        item.targetRot.set(0, dir * 0.9, dir * 0.12);
        item.scale = 0.72;
        item.lidAngle = -0.2;
      } else {
        // 所有位置/倾角都用 slot-offset 连续计算，滑动过程中没有跳变临界点。
        // 布局采用 her.blue 的精确对称扇形公式（幂函数 + 中间突出 + 朝外侧转）：
        //   x = sign(c) * (0.48 + |c|^0.92 * 0.68)
        //   z = -|c|^1.28 * 0.48 + (|c|<0.5 ? 0.35*(1-2|c|) : 0)
        //   rotY = |c|<0.35 ? -c*1.4 : -sign(c)*(1.06 + min(|c|-0.35,3)*0.06)
        //   scale = 1 - min(|c|,4)*0.03
        // 中间那张最大最清晰，两侧对称后退、缩小、朝外偏转露书脊，形成立体唱片架。
        // 位置用「槽位 - 小数偏移」连续计算（恒等于歌的连续位置 ti - scrollPos），
        // 滑动过程中没有跳变临界点。
        const pos = slot - offset;
        const hovered = hoveredIndex === ti;
        const c = pos;
        const h = Math.abs(c);
        const u = c < 0 ? -1 : (c > 0 ? 1 : 0);
        // 尺寸映射系数：盒宽 4.2 / her.blue 1.42 ≈ 2.96，把她的世界坐标放大到本场景。
        const K = 2.96;
        let px = u * (0.48 + Math.pow(h, 0.92) * 0.68) * K;
        let pz = (-Math.pow(h, 1.28) * 0.48 + (h < 0.5 ? 0.35 * (1 - h * 2) : 0)) * K;
        let py = -h * 0.03 * K;
        // 悬停：被悬停盒前移 + 略微放大，制造聚焦（不破坏扇形整体）。
        if (hovered) { px *= 1.0; pz += 0.6; py += 0.12; }
        item.targetPos.set(px, py, pz);
        // 朝外侧转露书脊：rotY 必须随 c 连续单调变化，中间(0)正对镜头、
        // 两侧饱和到约 1.1 rad(63°)。her.blue 原文是分段公式（|c|<0.35 时 -c*1.4，
        // 否则跳变到 -1.06），那是为「离散跳格」设计的，套到连续滑动会在 0.35 处
        // 产生 ~33° 的旋转跳变，盒子会先正对再猛地转到侧面。这里改成指数饱和的
        // 连续函数，消除跳变、滑动平滑。
        let rotY = Math.sign(c) * (1.1 * (1 - Math.exp(-Math.abs(c) * 1.6)));
        if (hovered) rotY *= 0.3;
        item.targetRot.set(0, rotY, Math.sin(c * 0.9) * 0.03);
        // 越靠两侧越缩小，最多缩 12%。
        item.scale = hovered ? 1.05 : (1 - Math.min(h, 4) * 0.03);
        // 半开角度只属于唱片架态；hover 在 focus 态被禁用，不会覆盖 180° 展开。
        item.lidAngle = hovered ? -0.42 : -0.26;
      }
      // 换绑时不再瞬移吸附：跨过半格那一刻 baseIndex 跳变，同一物理 case 的目标位姿
      // 会突变一整格，若直接 position.copy 会形成"闪现"。这里让缓动从当前位姿平滑追到
      // 新目标，盒体只是快速平移一格并换封面，观感连续、无跳变。
      if (item.rebound) item.rebound = false;
    }
    refreshHitData();
  }

  function resize() {
    if (disposed) return;
    const width = Math.max(1, host.clientWidth || 480);
    const height = Math.max(1, host.clientHeight || 480);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    refreshHitData();
    if (reduced) renderer.render(scene, camera);
  }
  window.addEventListener('resize', resize);
  resize();

  function animate(timestamp) {
    if (disposed) return;
    const delta = last ? Math.min((timestamp - last) / 1000, 0.1) : 0;
    // 首帧/后台标签页 delta 可能为 0，用 16.7ms 兜底，避免缓动系数塌成 0。
    const dt = delta || 0.0167;
    last = timestamp;
    // reduced-motion 下冻结镭射流光，否则前庭敏感用户仍会看到持续动效；
    // RAF 继续跑只是为了让用户明确要求的光盘旋转反馈保持有效。
    if (!reduced) {
      laserUniforms.uTime.value = timestamp / 1000;
      bokehUniforms.uTime.value = timestamp / 1000;
    }

    // pointermove 只记坐标；raycast 每帧至多一次，命中变化才触发重排。
    if (hoverPending && mode === 'shelf') {
      hoverPending = false;
      const next = hitAt(hoverX, hoverY);
      if (next !== hoveredIndex) {
        hoveredIndex = next;
        canvas.style.cursor = next >= 0 ? 'pointer' : 'grab';
        layoutDirty = true;
      }
    }

    // 滚轮增量必须攒到 RAF 里每帧只消费一次：触控板一帧常派发多个 wheel 事件，
    // 若在 onWheel 里直接改 scrollPos，同一帧位置会被反复推远/拉近，
    // 盒子跟着抖动、封面纹理也会闪烁；帧末统一施加才是连续平滑的滚动。
    if (wheelAccum) {
      // wheelAccum 在 onWheel 里已乘 0.008 换算成「盒位」；scrollBy 内部会 clamp 到 [0, total-1] 并置脏布局。
      scrollBy(wheelAccum);
      wheelAccum = 0; // 撞到边界也要清零，否则边界处会一直攒着增量回放。
    }

    // 连续 scrollPos 的每个小数变化都会置脏，本帧重算目标后立刻追随。
    if (layoutDirty) layout();

    // 统一缓动：拖拽时加大 lambda 让盒紧跟指针，松手后自动回到柔和阻尼。
    const ease = easeFactor(dragging && mode === 'shelf' ? 24 : 10, dt);
    const easeLid = easeFactor(9, dt);
    const easeRot = easeFactor(14, dt);

    if (focusPivot && mode === 'focus') {
      // 旋转父 Group：盒盖与盘面整体跟随，不与 vinyl.rotation.z 的播放自转冲突。
      focusPivot.rotation.y += (caseTargetY - focusPivot.rotation.y) * easeRot;
      focusPivot.rotation.x += (caseTargetX - focusPivot.rotation.x) * easeRot;
    }

    if (animatingCases) {
      animatingCases = false;
      for (let i = 0; i < cases.length; i += 1) {
        const item = cases[i];
        if (!item.visible || item.settled) continue;
        animatingCases = true;
        if (reduced) {
          // reduced-motion 跳过 lerp 直接落终态，但光盘旋转保留（那是播放反馈本身）。
          item.root.position.copy(item.targetPos);
          item.root.rotation.set(item.targetRot.x, item.targetRot.y, item.targetRot.z);
          item.root.scale.setScalar(item.scale);
          item.lid.rotation.y = item.lidAngle;
          item.settled = true;
        } else {
          item.root.position.lerp(item.targetPos, ease);
          item.root.rotation.x += (item.targetRot.x - item.root.rotation.x) * ease;
          item.root.rotation.y += (item.targetRot.y - item.root.rotation.y) * ease;
          item.root.rotation.z += (item.targetRot.z - item.root.rotation.z) * ease;
          item.root.scale.setScalar(item.root.scale.x + (item.scale - item.root.scale.x) * ease);
          item.lid.rotation.y += (item.lidAngle - item.lid.rotation.y) * easeLid;
          // 收敛后吸附终值，避免无限小数抖动；拖拽期间目标一直变，不会提前收敛。
          if (near(item.root.position.x, item.targetPos.x)
            && near(item.root.position.y, item.targetPos.y)
            && near(item.root.position.z, item.targetPos.z)
            && near(item.root.rotation.x, item.targetRot.x)
            && near(item.root.rotation.y, item.targetRot.y)
            && near(item.root.rotation.z, item.targetRot.z)
            && near(item.root.scale.x, item.scale)
            && near(item.lid.rotation.y, item.lidAngle)) {
            item.root.position.copy(item.targetPos);
            item.root.rotation.set(item.targetRot.x, item.targetRot.y, item.targetRot.z);
            item.root.scale.setScalar(item.scale);
            item.lid.rotation.y = item.lidAngle;
            item.settled = true;
          }
        }
        // 封面镜像补偿：θ=-π 时法线翻面，按开盖进度把封面自身转回正面；
        // 只作用于 focus 展开态，shelf 的半开角度不受影响。
        if (mode === 'focus' && item.trackIndex === focusIndex) {
          const open = Math.max(0, Math.min(1, -item.lid.rotation.y / Math.PI));
          item.cover.rotation.y = Math.PI * open;
        } else if (item.cover.rotation.y !== 0) {
          item.cover.rotation.y = 0;
        }
      }
    }

    // 播放自转与盒位收敛无关：即使所有盒子静止，黑胶也必须每帧推进。
    cases.forEach((item) => {
      if (!item.visible) return;
      if (playing) item.vinyl.rotation.z += delta * 0.85;
    });
    renderer.render(scene, camera);
    raf = window.requestAnimationFrame(animate);
  }

  // 先摆好初态再启动 RAF，避免所有盒子从原点一起飞入。
  layout();
  cases.forEach((item) => {
    if (!item.visible) return;
    item.root.position.copy(item.targetPos);
    item.root.rotation.set(item.targetRot.x, item.targetRot.y, item.targetRot.z);
    item.root.scale.setScalar(item.scale);
    item.lid.rotation.y = item.lidAngle;
    item.settled = true;
  });
  animatingCases = false;
  // 减少动态效果下也必须启动 RAF：滚轮/拖拽/开盖/旋转/双击复位等交互只改状态，
  // 需要每帧重绘才能把变化反映到画面；animate 内已有 reduced 分支会冻结流光(uTime)、
  // 让盒位跳过 lerp 直接落终态，不会引入动画，因此不违反 prefers-reduced-motion。
  // 原来 reduced 时只 render 一帧就退出循环，导致所有交互后画面完全冻结。
  raf = window.requestAnimationFrame(animate);

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  /** 用隐形 hitMesh 做命中判断，避免透明盒壳的物理材质影响射线结果。 */
  function hitAt(clientX, clientY) {
    const rect = canvasRect || canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return -1;
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const targets = hitTargets;
    const hits = raycaster.intersectObjects(targets, false);
    return hits.length ? hits[0].object.userData.index : -1;
  }

  /**
   * 连续滚动：delta 可为任意小数（键盘 ±1、拖拽像素换算、滚轮增量），
   * 只做区间 clamp，不再把位置吸附到整数格；目标位姿立即重算，盒体再由缓动追随。
   */
  function scrollBy(delta) {
    if (!Number.isFinite(delta) || delta === 0) return;
    const next = Math.max(0, Math.min(total - 1, scrollPos + delta));
    if (next === scrollPos) return;
    scrollPos = next;
    hoveredIndex = -1;
    canvas.style.cursor = 'grab';
    layoutDirty = true;
  }

  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;
  let moved = 0;

  /** 复位视角：只清目标角，RAF 里的阻尼会让盒平滑转回正面。 */
  function resetView() {
    caseTargetY = 0;
    caseTargetX = 0;
    caseBaseY = 0;
    caseBaseX = 0;
    lastTap = 0;
  }

  function onPointerDown(event) {
    // 只响应鼠标左键/触摸；右键不参与唱片架交互。
    if (event.button !== undefined && event.button !== 0) return;
    dragging = true;
    startX = lastX = event.clientX;
    startY = lastY = event.clientY;
    moved = 0;
    if (mode === 'focus') {
      // 展开态左键拖动 = 旋转整个盒；shelf 态拖动仍用于左右滑唱片。
      caseBaseY = caseTargetY;
      caseBaseX = caseTargetX;
    }
    if (canvas.setPointerCapture && event.pointerId !== undefined) {
      try { canvas.setPointerCapture(event.pointerId); } catch (err) { /* 捕获失败不影响拖拽 */ }
    }
  }

  function onPointerMove(event) {
    if (dragging) {
      const dx = event.clientX - lastX;
      const dy = event.clientY - lastY;
      lastX = event.clientX;
      lastY = event.clientY;
      moved = Math.abs(event.clientX - startX) + Math.abs(event.clientY - startY);
      if (mode === 'focus') {
        // 只写目标角度；X 轴俯仰限幅 ±0.35，避免盒翻过头露出背面。
        caseTargetY = caseBaseY + (event.clientX - startX) * 0.006;
        caseTargetX = Math.max(-0.35, Math.min(0.35, caseBaseX + (event.clientY - startY) * 0.004));
        return;
      }
      // 跟手：每移动约 90px 滚动一格，像素增量直接换算成小数位置，不再攒够整格才跳。
      if (total > 1) scrollBy(-dx / 90);
      return;
    }
    if (mode !== 'shelf') return;
    // 悬停命中直接用射线；命中变化才重算目标，保持 hover 抬升与倾斜跟手。
    const next = hitAt(event.clientX, event.clientY);
    if (next !== hoveredIndex) {
      hoveredIndex = next;
      canvas.style.cursor = next >= 0 ? 'pointer' : 'grab';
      layout();
    }
  }

  function onPointerUp(event) {
    if (!dragging) return;
    dragging = false;
    if (mode === 'focus') {
      // 双击（触摸为双击轻点）复位视角；单击不会误触发展开逻辑。
      const now = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
      if (moved < 7 && now - lastTap < 320) resetView();
      lastTap = now;
      return;
    }
    // 位移小于 7px 才算点击；拖动结束后不再误触发展开。
    if (moved < 7 && mode === 'shelf') {
      const hit = hitAt(event.clientX, event.clientY);
      if (hit >= 0) focusTrack(hit);
    }
  }

  function onPointerCancel() { dragging = false; }
  function onPointerLeave() {
    hoveredIndex = -1;
    canvas.style.cursor = 'grab';
    layout();
  }

  function onDoubleClick() {
    if (mode === 'focus') resetView();
  }

  /** 横向滚轮/触控板滑动：只累加像素增量，真正的滚动每帧统一施加一次。 */
  function onWheel(event) {
    if (mode !== 'shelf' || total < 2) return;
    event.preventDefault();
    // 0.008：普通滚轮一格约 0.8 盒位；触控板则按真实 delta 连续推进，不再一格一格跳。
    wheelAccum += (event.deltaX + event.deltaY) * 0.008;
  }

  canvas.style.cursor = 'grab';
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerCancel);
  canvas.addEventListener('pointerleave', onPointerLeave);
  canvas.addEventListener('dblclick', onDoubleClick);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  function focusTrack(index) {
    if (index < 0 || index >= total) return;
    mode = 'focus';
    focusIndex = index;
    scrollPos = index;
    hoveredIndex = -1;
    wheelAccum = 0;
    canvas.style.cursor = 'grab';
    // 展开态按 focusIndex 固定排布：重置所有 case 的粘性绑定，让 layout 重新初始化。
    for (let i = 0; i < cases.length; i += 1) cases[i].trackIndex = -1;
    // 点击哪张就把左栏当前曲目同步到哪张；只切曲不播放，沿用既有约定。
    if (control && typeof control.select === 'function') control.select(index);
    layout();
    // 每张新展开的盒都从正面开始，旧盒残留的旋转角不跟着带过来。
    focusPivot = null;
    for (let i = 0; i < cases.length; i += 1) {
      const item = cases[i];
      if (item.visible && item.trackIndex === focusIndex) { focusPivot = item.pivot; break; }
    }
    if (focusPivot) focusPivot.rotation.set(0, 0, 0);
    resetView();
  }

  function showShelf() {
    mode = 'shelf';
    focusIndex = -1;
    hoveredIndex = -1;
    wheelAccum = 0;
    canvas.style.cursor = 'grab';
    // 回到唱片架时清掉展开态的盒旋转，浏览时不会被歪着的盒干扰。
    if (focusPivot) focusPivot.rotation.set(0, 0, 0);
    focusPivot = null;
    // 重置粘性绑定，让 shelf 态围绕当前 scrollPos 重新排布。
    for (let i = 0; i < cases.length; i += 1) cases[i].trackIndex = -1;
    resetView();
    layout();
  }

  /** 只有 playing 为 true 才转；暂停停在当前角度，不做归零重置。 */
  function setPlaying(value) {
    playing = !!value;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    window.cancelAnimationFrame(raf);
    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointerup', onPointerUp);
    canvas.removeEventListener('pointercancel', onPointerCancel);
    canvas.removeEventListener('pointerleave', onPointerLeave);
    canvas.removeEventListener('dblclick', onDoubleClick);
    canvas.removeEventListener('wheel', onWheel);
    window.removeEventListener('resize', resize);

    scene.traverse((object) => {
      if (!object) return;
      if (object.isMesh || object.isPoints || object.isLine) {
        if (object.geometry && typeof object.geometry.dispose === 'function') object.geometry.dispose();
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        materials.forEach((material) => {
          if (!material || typeof material.dispose !== 'function') return;
          const map = material.map;
          if (map && typeof map.dispose === 'function') map.dispose();
          material.dispose();
        });
      }
    });
    // 缓存里可能有未被任何盒子引用的失败纹理，必须单独释放，否则 GPU 资源泄漏。
    textureCache.forEach((texture) => {
      if (texture && typeof texture.dispose === 'function') texture.dispose();
    });
    placeholder.dispose();
    renderer.dispose();
    if (typeof renderer.forceContextLoss === 'function') renderer.forceContextLoss();
    if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
  }

  function isFocused() {
    return mode === 'focus';
  }

  return { dispose, showShelf, focusTrack, setPlaying, scrollBy, isFocused };
}

export default { createCdScene, createShelfScene };
