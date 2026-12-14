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
}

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

export function createToyMaterial(opts: ToyToonOptions = {}): THREE.MeshStandardMaterial {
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
  });
  return applyToyToonShader(mat, opts.rimColor ?? 0xffe6bd, opts.rimStrength ?? 0.22);
}

/**
 * Adds a thin crisp dark-navy inverted-hull outline to aircraft meshes
 * so toy planes stay super readable against clouds and ocean without cluttering the world.
 */
export function addSelectiveAircraftOutline(
  root: THREE.Object3D,
  thickness = 0.028,
  outlineColor = 0x151e29,
): THREE.Mesh[] {
  const outlineMat = new THREE.MeshBasicMaterial({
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

  const toAdd: Array<{ parent: THREE.Object3D; mesh: THREE.Mesh }> = [];
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      // Skip transparent glass / prop blur / decals
      if (mat && (mat as THREE.Material).transparent) return;
      if (mesh.name.includes('star') || mesh.name.includes('blur') || mesh.name.includes('windscreen')) return;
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
