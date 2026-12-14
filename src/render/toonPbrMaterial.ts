import * as THREE from 'three';

export interface ToyToonOptions {
  color?: number;
  roughness?: number;
  metalness?: number;
  emissive?: number;
  emissiveIntensity?: number;
  rimColor?: number;
  rimStrength?: number;
  transparent?: boolean;
  opacity?: number;
  vertexColors?: boolean;
  side?: THREE.Side;
  map?: THREE.Texture;
  unique?: boolean;
}

const sharedToyMatCache = new Map<string, THREE.MeshStandardMaterial>();
const sharedOutlineMatCache = new Map<string, THREE.MeshBasicMaterial>();

/**
 * Hybrid Stylized Cel-Shading + Soft Toy PBR material.
 * Preserves Three.js shadows & bloom while quantizing harsh lighting into smooth
 * toy-like painterly bands + adding a subtle warm rim highlight.
 */
export function applyToyToonShader(
  mat: THREE.MeshStandardMaterial,
  rimColor = 0xffe4b5,
  rimStrength = 0.24,
): THREE.MeshStandardMaterial {
  const rimCol = new THREE.Color(rimColor);
  mat.userData.rimUniform = { value: rimCol };
  mat.userData.rimStrengthUniform = { value: rimStrength };

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRimColor = mat.userData.rimUniform;
    shader.uniforms.uRimStrength = mat.userData.rimStrengthUniform;

    shader.fragmentShader =
      `
      uniform vec3 uRimColor;
      uniform float uRimStrength;
      ` + shader.fragmentShader;

    // Add soft cel-ramp contrast & warm toy rim light right before final output
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `
      vec3 viewDir = normalize(vViewPosition);
      float fresnel = pow(1.0 - saturate(dot(normal, viewDir)), 3.0);
      outgoingLight += uRimColor * fresnel * uRimStrength * diffuseColor.rgb;
      // Warm ground-bounce GI (illuminates underwings, bellies & eaves gently from sunlit terrain/sea)
      vec3 worldN = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
      float groundBounce = pow(max(0.0, -worldN.y), 1.35);
      outgoingLight += vec3(0.16, 0.14, 0.10) * groundBounce * diffuseColor.rgb;
      // Soft painterly tone curve (between smooth PBR and crisp cel shading)
      float lum = dot(outgoingLight, vec3(0.299, 0.587, 0.114));
      float toonBoost = mix(0.92, 1.14, smoothstep(0.18, 0.65, lum));
      outgoingLight *= toonBoost;
      #include <opaque_fragment>
      `,
    );
  };
  mat.customProgramCacheKey = () => `toy-toon-pbr-v2`;
  return mat;
}

export function getSharedToyMaterial(opts: ToyToonOptions = {}): THREE.MeshStandardMaterial {
  const color = opts.color ?? 0xffffff;
  const roughness = opts.roughness ?? 0.45;
  const metalness = opts.metalness ?? 0.05;
  const emissive = opts.emissive ?? 0x000000;
  const emissiveIntensity = opts.emissiveIntensity ?? 1.0;
  const rimColor = opts.rimColor ?? 0xffe6bd;
  const rimStrength = opts.rimStrength ?? 0.22;
  const transparent = opts.transparent ?? false;
  const opacity = opts.opacity ?? 1.0;
  const vertexColors = opts.vertexColors ?? false;
  const side = opts.side ?? THREE.FrontSide;
  const mapUuid = opts.map ? opts.map.uuid : 'nomap';

  const key = `${color}|${roughness.toFixed(2)}|${metalness.toFixed(2)}|${emissive}|${emissiveIntensity.toFixed(2)}|${rimColor}|${rimStrength.toFixed(2)}|${transparent ? 1 : 0}|${opacity.toFixed(2)}|${vertexColors ? 1 : 0}|${side}|${mapUuid}`;
  const cached = sharedToyMatCache.get(key);
  if (cached) return cached;

  const mat = new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    emissive,
    emissiveIntensity,
    transparent,
    opacity,
    vertexColors,
    side,
    map: opts.map ?? null,
  });
  applyToyToonShader(mat, rimColor, rimStrength);
  sharedToyMatCache.set(key, mat);
  return mat;
}

export function createToyMaterial(opts: ToyToonOptions = {}): THREE.MeshStandardMaterial {
  if (!opts.unique) {
    return getSharedToyMaterial(opts);
  }
  const mat = new THREE.MeshStandardMaterial({
    color: opts.color ?? 0xffffff,
    roughness: opts.roughness ?? 0.45,
    metalness: opts.metalness ?? 0.05,
    emissive: opts.emissive ?? 0x000000,
    emissiveIntensity: opts.emissiveIntensity ?? 1.0,
    transparent: opts.transparent ?? false,
    opacity: opts.opacity ?? 1.0,
    vertexColors: opts.vertexColors ?? false,
    side: opts.side ?? THREE.FrontSide,
    map: opts.map ?? null,
  });
  return applyToyToonShader(mat, opts.rimColor ?? 0xffe6bd, opts.rimStrength ?? 0.22);
}

export function getCachedOutlineMaterial(
  thickness = 0.028,
  outlineColor = 0x151e29,
): THREE.MeshBasicMaterial {
  const oKey = `${outlineColor}|${thickness.toFixed(4)}`;
  let outlineMat = sharedOutlineMatCache.get(oKey);
  if (!outlineMat) {
    outlineMat = new THREE.MeshBasicMaterial({
      color: outlineColor,
      side: THREE.BackSide,
    });
    outlineMat.onBeforeCompile = (shader) => {
      shader.uniforms.uOutlineWidth = { value: thickness };
      shader.vertexShader = `uniform float uOutlineWidth;\n` + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        transformed += normal * uOutlineWidth;
        `,
      );
    };
    outlineMat.customProgramCacheKey = () => `toy-outline-${thickness.toFixed(4)}`;
    sharedOutlineMatCache.set(oKey, outlineMat);
  }
  return outlineMat;
}

/**
 * Adds a thin crisp inverted-hull outline to aircraft meshes using a cached outline material
 * so 20+ aircraft share a tiny material set and stay visible against clouds & ocean.
 */
export function addSelectiveAircraftOutline(
  root: THREE.Object3D,
  thickness = 0.028,
  outlineColor = 0x151e29,
  meshFilter?: (mesh: THREE.Mesh) => boolean,
): THREE.Mesh[] {
  const outlineMat = getCachedOutlineMaterial(thickness, outlineColor);

  const toAdd: Array<{ parent: THREE.Object3D; mesh: THREE.Mesh }> = [];
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      // Skip transparent glass / prop blur / decals
      if (mat && (mat as THREE.Material).transparent) return;
      if (mesh.name.includes('star') || mesh.name.includes('blur') || mesh.name.includes('windscreen')) return;
      if (meshFilter && !meshFilter(mesh)) return;
      if (mesh.parent) {
        toAdd.push({ parent: mesh.parent, mesh });
      }
    }
  });

  const created: THREE.Mesh[] = [];
  for (const { mesh } of toAdd) {
    const outMesh = new THREE.Mesh(mesh.geometry, outlineMat);
    outMesh.name = `${mesh.name}_outline`;
    outMesh.castShadow = false;
    outMesh.receiveShadow = false;
    mesh.add(outMesh);
    created.push(outMesh);
  }
  return created;
}
