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

export type ToyMaterial = THREE.MeshStandardMaterial | THREE.MeshLambertMaterial;

const sharedToyMatCache = new Map<string, ToyMaterial>();
const sharedOutlineMatCache = new Map<string, THREE.MeshBasicMaterial>();

function injectToyRimAndBounce<T extends THREE.MeshStandardMaterial | THREE.MeshLambertMaterial>(
  mat: T,
  rimColor: number,
  rimStrength: number,
  cacheTag: string,
): T {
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

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `
      vec3 viewDir = normalize(vViewPosition);
      float fresnel = pow(1.0 - saturate(dot(normal, viewDir)), 3.0);
      outgoingLight += uRimColor * fresnel * uRimStrength * diffuseColor.rgb;
      vec3 worldN = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
      float groundBounce = pow(max(0.0, -worldN.y), 1.35);
      outgoingLight += vec3(0.16, 0.14, 0.10) * groundBounce * diffuseColor.rgb;
      float lum = dot(outgoingLight, vec3(0.299, 0.587, 0.114));
      float toonBoost = mix(0.92, 1.14, smoothstep(0.18, 0.65, lum));
      outgoingLight *= toonBoost;
      #include <opaque_fragment>
      `,
    );
  };
  mat.customProgramCacheKey = () => cacheTag;
  return mat;
}

/**
 * Full-PBR stylized cel-shading material for glossy/metallic hero meshes (aircraft, dome).
 */
export function applyToyToonShader(
  mat: THREE.MeshStandardMaterial,
  rimColor = 0xffe4b5,
  rimStrength = 0.24,
): THREE.MeshStandardMaterial {
  return injectToyRimAndBounce(mat, rimColor, rimStrength, 'toy-toon-pbr-v2');
}

/**
 * Ultra-fast stylized Lambert cel-shading material (~2.5x lower fragment ALU cost vs GGX PBR!)
 * preserving identical painterly cel-contrast, warm rim & ground-bounce GI for matte world geometry.
 */
export function applyToyLambertShader(
  mat: THREE.MeshLambertMaterial,
  rimColor = 0xffe4b5,
  rimStrength = 0.20,
): THREE.MeshLambertMaterial {
  return injectToyRimAndBounce(mat, rimColor, rimStrength, 'toy-toon-lambert-v1');
}

function buildToyMatInstance(opts: ToyToonOptions): ToyMaterial {
  const roughness = opts.roughness ?? 0.45;
  const metalness = opts.metalness ?? 0.05;
  const rimColor = opts.rimColor ?? 0xffe6bd;
  const rimStrength = opts.rimStrength ?? 0.22;

  // Use ultra-fast Lambert cel-shader for matte non-metallic surfaces (terrain, trees, houses, clouds)
  if (metalness <= 0.05 && roughness >= 0.45) {
    const lam = new THREE.MeshLambertMaterial({
      color: opts.color ?? 0xffffff,
      emissive: opts.emissive ?? 0x000000,
      emissiveIntensity: opts.emissiveIntensity ?? 1.0,
      transparent: opts.transparent ?? false,
      opacity: opts.opacity ?? 1.0,
      vertexColors: opts.vertexColors ?? false,
      side: opts.side ?? THREE.FrontSide,
      map: opts.map ?? null,
    });
    return applyToyLambertShader(lam, rimColor, rimStrength);
  }

  const std = new THREE.MeshStandardMaterial({
    color: opts.color ?? 0xffffff,
    roughness,
    metalness,
    emissive: opts.emissive ?? 0x000000,
    emissiveIntensity: opts.emissiveIntensity ?? 1.0,
    transparent: opts.transparent ?? false,
    opacity: opts.opacity ?? 1.0,
    vertexColors: opts.vertexColors ?? false,
    side: opts.side ?? THREE.FrontSide,
    map: opts.map ?? null,
  });
  return applyToyToonShader(std, rimColor, rimStrength);
}

export function getSharedToyMaterial(opts: ToyToonOptions = {}): ToyMaterial {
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
  const kind = metalness <= 0.05 && roughness >= 0.45 ? 'lam' : 'std';

  const key = `${kind}|${color}|${roughness.toFixed(2)}|${metalness.toFixed(2)}|${emissive}|${emissiveIntensity.toFixed(2)}|${rimColor}|${rimStrength.toFixed(2)}|${transparent ? 1 : 0}|${opacity.toFixed(2)}|${vertexColors ? 1 : 0}|${side}|${mapUuid}`;
  const cached = sharedToyMatCache.get(key);
  if (cached) return cached;

  const mat = buildToyMatInstance(opts);
  sharedToyMatCache.set(key, mat);
  return mat;
}

export function createToyMaterial(opts: ToyToonOptions = {}): ToyMaterial {
  if (!opts.unique) {
    return getSharedToyMaterial(opts);
  }
  return buildToyMatInstance(opts);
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
