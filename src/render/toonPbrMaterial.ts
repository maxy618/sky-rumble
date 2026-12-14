import * as THREE from 'three';
import type { AtmosphereTheme } from './skyAtmosphere';

export const GLOBAL_LIGHT_UNIFORMS = {
  uSunDir: { value: new THREE.Vector3(0.5, 0.7, 0.5).normalize() },
  uSunColor: { value: new THREE.Color(0xfff4dd) },
  uSkyColor: { value: new THREE.Color(0x9bd2f7) },
  uDayLight: { value: 1.0 },
  uNightFactor: { value: 0.0 },
  uRtxMode: { value: 0.0 },
  uWetness: { value: 0.0 },
};

export function updateGlobalLightingUniforms(
  theme: AtmosphereTheme,
  overcast: number,
  rtxMode = false,
  wetness = 0,
): void {
  const activeDir = theme.sunDir.y > -0.05 ? theme.sunDir : theme.moonDir;
  GLOBAL_LIGHT_UNIFORMS.uSunDir.value.copy(activeDir).normalize();
  GLOBAL_LIGHT_UNIFORMS.uSunColor.value.copy(theme.sunColor);
  GLOBAL_LIGHT_UNIFORMS.uSkyColor.value.copy(theme.horizonColor);
  GLOBAL_LIGHT_UNIFORMS.uNightFactor.value = theme.nightFactor;
  const dayClear = (1 - theme.nightFactor) * (1 - overcast * 0.65);
  GLOBAL_LIGHT_UNIFORMS.uDayLight.value = Math.max(0.06, dayClear);
  GLOBAL_LIGHT_UNIFORMS.uRtxMode.value = rtxMode ? 1.0 : 0.0;
  GLOBAL_LIGHT_UNIFORMS.uWetness.value = Math.max(0, Math.min(1, wetness));
}

export interface ToyToonOptions {
  color?: number;
  roughness?: number;
  metalness?: number;
  emissive?: number;
  emissiveIntensity?: number;
  emissiveMap?: THREE.Texture;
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
    shader.uniforms.uGlobalSunDir = GLOBAL_LIGHT_UNIFORMS.uSunDir;
    shader.uniforms.uGlobalSunColor = GLOBAL_LIGHT_UNIFORMS.uSunColor;
    shader.uniforms.uGlobalSkyColor = GLOBAL_LIGHT_UNIFORMS.uSkyColor;
    shader.uniforms.uGlobalDayLight = GLOBAL_LIGHT_UNIFORMS.uDayLight;
    shader.uniforms.uGlobalNightFactor = GLOBAL_LIGHT_UNIFORMS.uNightFactor;
    shader.uniforms.uGlobalRtxMode = GLOBAL_LIGHT_UNIFORMS.uRtxMode;
    shader.uniforms.uGlobalWetness = GLOBAL_LIGHT_UNIFORMS.uWetness;

    shader.fragmentShader =
      `
      uniform vec3 uRimColor;
      uniform float uRimStrength;
      uniform vec3 uGlobalSunDir;
      uniform vec3 uGlobalSunColor;
      uniform vec3 uGlobalSkyColor;
      uniform float uGlobalDayLight;
      uniform float uGlobalNightFactor;
      uniform float uGlobalRtxMode;
      uniform float uGlobalWetness;
      ` + shader.fragmentShader;

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `
      vec3 viewDir = normalize(vViewPosition);
      float fresnel = pow(max(1e-4, 1.0 - saturate(dot(normal, viewDir))), 3.0);
      vec3 sunViewDir = normalize((viewMatrix * vec4(uGlobalSunDir, 0.0)).xyz);
      float sunRimMask = 0.22 + 0.78 * pow(max(1e-4, dot(-viewDir, sunViewDir) * 0.5 + 0.5), 2.0);
      vec3 rimTint = mix(uRimColor, uGlobalSunColor, 0.65);
      outgoingLight += rimTint * fresnel * uRimStrength * sunRimMask * (0.14 + 0.86 * uGlobalDayLight) * diffuseColor.rgb;
      vec3 worldN = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
      float groundBounce = pow(max(1e-4, -worldN.y), 1.35);
      outgoingLight += vec3(0.28, 0.25, 0.19) * groundBounce * uGlobalDayLight * diffuseColor.rgb;
      float skyBounce = pow(max(1e-4, worldN.y), 1.8);
      outgoingLight += uGlobalSkyColor * skyBounce * (0.05 + 0.12 * uGlobalDayLight) * diffuseColor.rgb;
      outgoingLight += diffuseColor.rgb * 0.14 * uGlobalDayLight;
      float viewMie = pow(max(1e-4, dot(-viewDir, sunViewDir)), 6.0);
      outgoingLight += uGlobalSunColor * viewMie * 0.06 * uGlobalDayLight * diffuseColor.rgb;
      if (uGlobalRtxMode > 0.5) {
        float rtxF = 0.04 + 0.96 * pow(max(1e-4, 1.0 - saturate(dot(normal, viewDir))), 4.5);
        vec3 rtxHalf = normalize(viewDir + sunViewDir);
        float rtxSpecExp = mix(48.0, 128.0, uGlobalWetness);
        float rtxSpec = pow(max(1e-4, dot(normal, rtxHalf)), rtxSpecExp) * mix(0.16, 0.58, uGlobalWetness);
        float rtxUpMask = 0.35 + 0.65 * smoothstep(-0.2, 0.7, worldN.y);
        outgoingLight += uGlobalSkyColor * rtxF * (0.07 + 0.20 * uGlobalWetness) * rtxUpMask * (0.28 + 0.72 * uGlobalDayLight);
        outgoingLight += uGlobalSunColor * rtxSpec * (0.18 + 0.78 * uGlobalDayLight) * (0.35 + 0.65 * rtxF);
        float sideSunBounce = max(0.0, dot(worldN, -normalize(uGlobalSunDir))) * 0.12;
        outgoingLight += vec3(0.32, 0.26, 0.18) * groundBounce * 0.42 * uGlobalDayLight * diffuseColor.rgb;
        outgoingLight += mix(uGlobalSunColor, uGlobalSkyColor, 0.45) * sideSunBounce * uGlobalDayLight * diffuseColor.rgb;
      }
      float lum = dot(outgoingLight, vec3(0.299, 0.587, 0.114));
      float toonBoost = mix(mix(1.02, 0.86, uGlobalNightFactor), mix(1.16, 1.04, uGlobalNightFactor), smoothstep(0.16, 0.62, lum));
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
  return injectToyRimAndBounce(mat, rimColor, rimStrength, 'toy-toon-pbr-v5');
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
  return injectToyRimAndBounce(mat, rimColor, rimStrength, 'toy-toon-lambert-v4');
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
      emissiveMap: opts.emissiveMap ?? null,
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
    emissiveMap: opts.emissiveMap ?? null,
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
  const emissiveMapUuid = opts.emissiveMap ? opts.emissiveMap.uuid : 'noemap';
  const kind = metalness <= 0.05 && roughness >= 0.45 ? 'lam' : 'std';

  const key = `${kind}|${color}|${roughness.toFixed(2)}|${metalness.toFixed(2)}|${emissive}|${emissiveIntensity.toFixed(2)}|${rimColor}|${rimStrength.toFixed(2)}|${transparent ? 1 : 0}|${opacity.toFixed(2)}|${vertexColors ? 1 : 0}|${side}|${mapUuid}|${emissiveMapUuid}`;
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
