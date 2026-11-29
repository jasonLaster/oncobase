import {
  Color,
  CubicBezierCurve3,
  DirectionalLight,
  Float32BufferAttribute,
  Group,
  HemisphereLight,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OrthographicCamera,
  Scene,
  SphereGeometry,
  TubeGeometry,
  Vector3,
  WebGLRenderer,
  type BufferGeometry,
  type Material,
} from "three";
import { AVATAR_REACTION_MS } from "./contract";

type XYZ = [number, number, number];

function sprigModel() {
  const body = new Group();
  const sphere = new SphereGeometry(1, 32, 24);
  const geometries: BufferGeometry[] = [sphere];
  const materials: Material[] = [];
  const clay = (color: number, roughness = 0.72) => {
    const material = new MeshStandardMaterial({ color, roughness });
    materials.push(material);
    return material;
  };
  const lavender = clay(0xa17bd8);
  const paws = clay(0x956ccf);
  const leafDark = clay(0x8a5cc6);
  const leafLight = clay(0xc398f2);
  const stem = clay(0x7954aa);
  const ink = clay(0x2a241e, 0.28);
  const cheeks = clay(0xee9fba);
  const mouth = clay(0x442922);
  const tongue = clay(0xd58176);
  const shine = new MeshBasicMaterial({ color: 0xfff8e5 });
  materials.push(shine);

  function oval(parent: Group, material: Material, position: XYZ, scale: XYZ) {
    const mesh = new Mesh(sphere, material);
    mesh.position.set(...position);
    mesh.scale.set(...scale);
    parent.add(mesh);
    return mesh;
  }

  function tube(parent: Group, material: Material, radius: number, points: [XYZ, XYZ, XYZ, XYZ]) {
    const [start, first, second, end] = points.map(point => new Vector3(...point));
    const geometry = new TubeGeometry(new CubicBezierCurve3(start, first, second, end), 18, radius, 8, false);
    geometries.push(geometry);
    parent.add(new Mesh(geometry, material));
  }

  // One continuous pear-shaped silhouette with a pale patch that hugs its front.
  const pear = new SphereGeometry(1, 64, 48);
  geometries.push(pear);
  const vertices = pear.attributes.position;
  const colors = new Float32Array(vertices.count * 3);
  const belly = new Color(0xe2cdf7);
  const color = new Color();
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i);
    const y = vertices.getY(i);
    const z = vertices.getZ(i);
    const taper = 1 - 0.19 * y;
    vertices.setXYZ(i, x * taper, y, z * taper);

    const distance = Math.hypot(x / 0.64, (y + 0.49) / 0.49);
    const front = MathUtils.smoothstep(z, 0.03, 0.25);
    const patch = front * (1 - MathUtils.smoothstep(distance, 0.86, 1.08));
    color.copy(lavender.color).lerp(belly, patch).toArray(colors, i * 3);
  }
  pear.computeVertexNormals();
  pear.setAttribute("color", new Float32BufferAttribute(colors, 3));
  const skin = new MeshStandardMaterial({ vertexColors: true, roughness: lavender.roughness });
  materials.push(skin);
  const torso = new Mesh(pear, skin);
  torso.scale.set(0.9, 0.83, 0.73);
  torso.position.y = -0.13;
  body.add(torso);

  const eyes: Group[] = [];
  const feet: Mesh[] = [];
  for (const side of [-1, 1]) {
    const foot = oval(body, paws, [side * 0.37, -0.79, 0.34], [0.26, 0.18, 0.29]);
    foot.rotation.y = side * 0.28;
    feet.push(foot);
    oval(body, lavender, [side * 0.67, -0.40, 0.47], [0.17, 0.22, 0.17]).rotation.z = side * 0.34;
    oval(body, cheeks, [side * 0.51, -0.18, 0.605], [0.118, 0.075, 0.036]).rotation.y = side * 0.48;

    const eye = new Group();
    eye.position.set(side * 0.30, 0.085, 0.656);
    eye.rotation.y = side * 0.16;
    oval(eye, ink, [0, 0, 0], [0.143, 0.166, 0.080]);
    oval(eye, shine, [-0.038, 0.052, 0.071], [0.032, 0.036, 0.015]);
    oval(eye, shine, [0.043, -0.044, 0.074], [0.013, 0.014, 0.009]);
    eyes.push(eye);
    body.add(eye);
  }

  const smile = new Group();
  tube(smile, mouth, 0.021, [[-0.113, -0.17, 0.743], [-0.069, -0.263, 0.762], [0.069, -0.263, 0.762], [0.113, -0.17, 0.743]]);
  oval(smile, mouth, [-0.113, -0.17, 0.743], [0.021, 0.021, 0.021]);
  oval(smile, mouth, [0.113, -0.17, 0.743], [0.021, 0.021, 0.021]);
  const speech = new Group();
  speech.position.set(0, -0.21, 0.746);
  oval(speech, mouth, [0, 0, 0], [0.126, 0.113, 0.041]);
  oval(speech, tongue, [0.016, -0.06, 0.031], [0.06, 0.026, 0.018]);
  speech.visible = false;
  body.add(smile, speech);

  const crown = new Group();
  crown.position.set(0, 0.59, 0);
  body.add(crown);
  tube(crown, stem, 0.053, [[0, 0, 0], [-0.02, 0.14, 0], [-0.08, 0.24, 0.015], [-0.04, 0.32, 0.04]]);

  function leaf(material: Material, length: number, width: number, tilt: number, twist: number) {
    // Bend a closed surface so each leaf keeps volume at the tips and edges.
    const blade = sphere.clone();
    const positions = blade.attributes.position;
    for (let i = 0; i < positions.count; i++) {
      const t = (positions.getY(i) + 1) / 2;
      positions.setXYZ(i, positions.getX(i) * width, t * length, positions.getZ(i) * 0.066 + t * t * 0.16);
    }
    blade.computeVertexNormals();
    geometries.push(blade);
    const leaf = new Mesh(blade, material);
    leaf.position.set(-0.04, 0.3, 0.04);
    leaf.rotation.set(0.16, twist, tilt);
    crown.add(leaf);
  }

  leaf(leafDark, 0.59, 0.163, 1.12, 0.22);
  leaf(leafLight, 0.72, 0.187, -0.94, -0.34);

  return {
    body, eyes, feet, crown, smile, speech,
    dispose() {
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
    },
  };
}

export function mountSprig(surface: HTMLSpanElement, avatar: HTMLElement) {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("webgl2", { alpha: true, antialias: true });
  if (!context) return;

  const renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  // The square widget is capped at 88 CSS pixels. Two pixels per CSS pixel
  // are enough here and keep the draw buffer small throughout a call.
  renderer.setSize(176, 176, false);
  const scene = new Scene();
  const camera = new OrthographicCamera(-1.34, 1.34, 1.34, -1.34, 0.1, 20);
  camera.position.set(0, 0.61, 6);
  camera.lookAt(0, 0.16, 0);

  const key = new DirectionalLight(0xfff1d3, 2.1);
  key.position.set(-3, 5, 4);
  const rim = new DirectionalLight(0xd7f3ff, 1.35);
  rim.position.set(3, 3, -4);
  scene.add(new HemisphereLight(0xfff9ee, 0xbd9e84, 1.6), key, rim);
  const { body, eyes, feet, crown, smile, speech, dispose } = sprigModel();
  scene.add(body);
  surface.append(canvas);

  let lastDraw = -Infinity;
  let opening = 0;
  const start = performance.now();

  function draw(now: number) {
    if (now - lastDraw < 30) return;
    const state = avatar.dataset.state;
    const level = Number(avatar.style.getPropertyValue("--talk-level")) || 0;
    const time = (now - start) / 1000;
    const attentive = state === "hearing";
    const thinking = state === "thinking";
    const muted = state === "muted";
    const reaction = avatar.dataset.reaction;
    const progress = reaction
      ? MathUtils.clamp((now - Number(avatar.dataset.reactionStart)) / AVATAR_REACTION_MS, 0, 1)
      : 0;
    const laugh = reaction === "laugh";
    const twirl = reaction === "twirl" || reaction === "celebrate";
    const wiggle = laugh || reaction === "celebrate"
      ? Math.sin(progress * Math.PI * 7) * Math.sin(progress * Math.PI)
      : 0;
    const voiceOpening = state === "speaking" ? Math.min(1, level * 2.2) : 0;
    const targetOpening = Math.max(voiceOpening, laugh ? 0.8 * Math.abs(wiggle) : 0);
    opening += (targetOpening - opening) * 0.65;

    body.position.y = Math.sin(time * 2.4) * 0.035 + (attentive ? level * 0.045 : 0) + Math.abs(wiggle) * 0.065;
    body.rotation.y = Math.sin(time * 1.45) * 0.12 + (thinking ? 0.16 : 0);
    body.rotation.z = Math.sin(time * 1.8) * 0.025 + (attentive ? -0.08 : 0);
    crown.rotation.z = Math.sin(time * 2.4 + 0.8) * (0.08 + opening * 0.12);
    crown.rotation.y = twirl ? Math.PI * 2 * MathUtils.smoothstep(progress, 0, 1) : 0;
    const blink = Math.max(0, 1 - Math.abs(time % 4.8 - 3.9) / 0.12);
    const squint = laugh ? Math.sin(progress * Math.PI) * 0.76 : 0;
    const eyeHeight = muted ? 0.15 : (attentive ? 1.10 : 1) - Math.max(blink * 0.9, squint);
    for (const eye of eyes) eye.scale.y = eyeHeight;
    feet.forEach((foot, index) => {
      const kick = index === 0 ? wiggle : -wiggle;
      foot.position.y = -0.79 + Math.max(0, kick) * 0.15;
      foot.rotation.z = kick * 0.38;
    });

    smile.visible = opening < 0.09;
    speech.visible = !smile.visible;
    speech.scale.set(1 - opening * 0.24, 0.25 + opening * 0.78, 1);

    renderer.render(scene, camera);
    lastDraw = now;
  }

  function showStill() {
    renderer.setAnimationLoop(null);
    delete surface.dataset.rendered;
  }

  const disposeScene = () => {
    showStill();
    canvas.removeEventListener("webglcontextlost", showStill);
    dispose();
    renderer.dispose();
    if (!context.isContextLost()) context.getExtension("WEBGL_lose_context")?.loseContext();
    canvas.remove();
  };

  canvas.addEventListener("webglcontextlost", showStill);
  try {
    draw(start);
    renderer.setAnimationLoop(draw);
  } catch {
    disposeScene();
    return;
  }
  surface.dataset.rendered = "true";
  return disposeScene;
}
