import * as THREE from 'three';

/**
 * True-Linear Physical Atmospheric Sky & Cumulus Cloud Dome.
 *
 * Why custom GLSL instead of Three's addon `Sky.js`?
 * Three r188's `Sky.js` executes `#include <tonemapping_fragment>` and `#include <colorspace_fragment>`
 * directly inside its own fragment shader. When rendered into an `EffectComposer` HalfFloat buffer
 * followed by `OutputPass`, the sky gets tone-mapped and gamma-encoded TWICE, washing the horizon
 * and buildings behind it into a milky white haze.
 *
 * `ClearSkyDome` outputs pure linear HDR radiance (no embedded gamma pass) so `OutputPass` applies
 * ACES Filmic tone-mapping and sRGB conversion exactly ONCE across the entire scene — producing
 * crystal-clear azure skies, crisp shaded cumulus clouds, warm golden sunsets, and deep starry nights.
 */
export class ClearSkyDome extends THREE.Mesh {
  constructor(radius = 3200) {
    const uniforms = {
      uSunDir: { value: new THREE.Vector3(0.5, 0.75, -0.4).normalize() },
      uDayFactor: { value: 1.0 },
      uGoldenFactor: { value: 0.0 },
      uNightFactor: { value: 0.0 },
      uCloudCover: { value: 0.18 },
      uTime: { value: 0.0 },
      uShowSun: { value: 1.0 },
    };

    const vertexShader = /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = position;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPos;
      }
    `;

    const fragmentShader = /* glsl */ `
      uniform vec3 uSunDir;
      uniform float uDayFactor;
      uniform float uGoldenFactor;
      uniform float uNightFactor;
      uniform float uCloudCover;
      uniform float uTime;
      uniform float uShowSun;

      varying vec3 vWorldDir;

      // Smooth 2D value noise for drifting cumulus clouds
      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      float fbmClouds(vec2 p) {
        float sum = 0.0;
        float amp = 0.52;
        mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
        for (int i = 0; i < 5; i++) {
          sum += amp * noise2(p);
          p = rot * p * 2.04 + vec2(1.7, 3.1);
          amp *= 0.5;
        }
        return sum;
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        vec3 sunDir = normalize(uSunDir);
        float up = clamp(dir.y, -0.2, 1.0);
        float upPos = max(0.0, up);
        float cosTheta = dot(dir, sunDir);

        // --- 1. Crisp Physical Linear Sky Gradient (Zenith -> Mid-Sky -> Clean Horizon) ---
        vec3 dayZenith  = vec3(0.032, 0.145, 0.48);   // deep rich azure blue in linear space
        vec3 dayMid     = vec3(0.095, 0.29,  0.68);   // vibrant sky blue
        vec3 dayHorizon = vec3(0.26,  0.47,  0.76);   // crisp clear-air horizon blue (never white!)

        vec3 overcastZenith  = vec3(0.16, 0.19, 0.24);
        vec3 overcastHorizon = vec3(0.24, 0.27, 0.32);

        vec3 duskZenith  = vec3(0.04, 0.07, 0.22);
        vec3 duskHorizon = vec3(0.68, 0.22, 0.07);

        vec3 nightZenith  = vec3(0.0025, 0.005, 0.015);
        vec3 nightHorizon = vec3(0.008,  0.014, 0.032);

        float hCurve = pow(1.0 - upPos, 2.6);
        float mCurve = smoothstep(0.0, 0.48, upPos);

        vec3 clearDay = mix(dayHorizon, mix(dayMid, dayZenith, mCurve), 1.0 - hCurve);
        vec3 cloudyDay = mix(overcastHorizon, overcastZenith, pow(upPos, 0.65));
        vec3 skyCol = mix(clearDay, cloudyDay, uCloudCover * 0.78);

        // Golden sunrise/sunset directional glow along solar azimuth
        vec3 duskCol = mix(duskHorizon, duskZenith, pow(upPos, 0.55));
        float sunAzimuthGlow = pow(max(0.0, cosTheta), 3.0) * (1.0 - upPos * 0.65);
        duskCol += vec3(0.85, 0.32, 0.08) * sunAzimuthGlow;
        skyCol = mix(skyCol, duskCol, uGoldenFactor * 0.82);

        // Transition smoothly to deep starry night sky
        vec3 nightCol = mix(nightHorizon, nightZenith, pow(upPos, 0.6));
        skyCol = mix(nightCol, skyCol, uDayFactor);

        // Subtle clean solar aureole & bloom-safe sun disc (max linear radiance <= 1.35 so UnrealBloom never whiteouts!)
        if (uShowSun > 0.5 && up > -0.02) {
          float sunVis = uDayFactor * (1.0 - uCloudCover * 0.88);
          float aureole = pow(max(0.0, cosTheta), 28.0) * 0.22;
          float disc = smoothstep(0.99935, 0.99975, cosTheta) * 1.15;
          vec3 sunTint = mix(vec3(1.0, 0.55, 0.22), vec3(1.0, 0.96, 0.88), smoothstep(0.0, 0.35, sunDir.y));
          skyCol += sunTint * (aureole + disc) * sunVis;
        }

        // --- 2. Perspective-Projected 3D Shaded Cumulus Clouds ---
        if (up > 0.015 && uCloudCover > 0.02) {
          float planeDist = 1.0 / (up + 0.11);
          vec2 cloudUV = dir.xz * planeDist * 1.45 + vec2(uTime * 0.012, uTime * 0.006);
          float n = fbmClouds(cloudUV);
          float nSun = fbmClouds(cloudUV + sunDir.xz * 0.09);

          float thresh = mix(0.64, 0.26, uCloudCover);
          float cDensity = smoothstep(thresh, thresh + 0.24, n);
          // Fade clouds cleanly well above the horizon line so distant buildings stay 100% crisp!
          float horizonFade = smoothstep(0.02, 0.16, up);
          float cAlpha = cDensity * horizonFade * min(1.0, uCloudCover * 1.45);

          // Cloud self-shadowing (bright sun-lit tops, cool shaded bases)
          float lit = clamp(0.55 + (n - nSun) * 2.8, 0.2, 1.0);
          vec3 cloudBright = mix(vec3(0.92, 0.48, 0.28), vec3(0.92, 0.95, 1.0), smoothstep(0.02, 0.28, sunDir.y));
          vec3 cloudShadow = mix(vec3(0.22, 0.26, 0.34), vec3(0.11, 0.13, 0.18), uCloudCover);
          vec3 cloudCol = mix(cloudShadow, cloudBright, lit) * mix(0.04, 1.0, uDayFactor);

          skyCol = mix(skyCol, cloudCol, cAlpha);
        }

        // Below horizon ground skirt (prevents bright seam below y=0)
        if (up < 0.0) {
          vec3 groundSkirt = mix(vec3(0.01, 0.012, 0.018), vec3(0.08, 0.11, 0.08), uDayFactor);
          skyCol = mix(skyCol, groundSkirt, smoothstep(0.0, -0.08, up));
        }

        gl_FragColor = vec4(skyCol, 1.0);
      }
    `;

    const mat = new THREE.ShaderMaterial({
      name: 'ClearSkyDomeShader',
      uniforms,
      vertexShader,
      fragmentShader,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      toneMapped: false, // OutputPass handles scene-wide ACES Filmic tone-mapping & sRGB once!
    });

    super(new THREE.SphereGeometry(radius, 36, 20), mat);
    this.frustumCulled = false;
  }
}
