import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

export const GRAPHICS_PRESETS = {
  Low: {
    shadows: false,
    shadowMapSize: 1024,
    shadowRadius: 55,
    bloom: false,
    smaa: false,
    maxPixelRatio: 1.0,
    drawDistance: 900,
    maxTraffic: 10,
    vegetationDensity: 0.4,
  },
  Medium: {
    shadows: true,
    shadowMapSize: 1536,
    shadowRadius: 85,
    bloom: true,
    smaa: false,
    maxPixelRatio: 1.35,
    drawDistance: 1350,
    maxTraffic: 18,
    vegetationDensity: 0.7,
  },
  High: {
    shadows: true,
    shadowMapSize: 2048,
    shadowRadius: 115,
    bloom: true,
    smaa: true,
    maxPixelRatio: 1.75,
    drawDistance: 1900,
    maxTraffic: 26,
    vegetationDensity: 1.0,
  },
  Ultra: {
    shadows: true,
    shadowMapSize: 4096,
    shadowRadius: 150,
    bloom: true,
    smaa: true,
    maxPixelRatio: 2.0,
    drawDistance: 2500,
    maxTraffic: 34,
    vegetationDensity: 1.25,
  },
};

/**
 * Manages Three.js Scene, WebGLRenderer, EffectComposer post-processing pipeline,
 * PBR environment map updates, and Low / Medium / High / Ultra graphics presets.
 */
export class SceneManager {
  constructor(container, settings) {
    this.container = container;
    this.scene = new THREE.Scene();
    // Near-zero default fog so clear daytime has tack-sharp visibility across the entire 2.4km world
    this.scene.fog = new THREE.FogExp2(0x7fb2e6, 0.00003);
    this.scene.environmentIntensity = 0.42;

    this.camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.14, 3800);

    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.96;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.info.autoReset = false;
    container.appendChild(this.renderer.domElement);

    this.maxAnisotropy = Math.min(16, this.renderer.capabilities.getMaxAnisotropy());

    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.pmrem.compileCubemapShader();
    this._envRT = null;

    this.presetName = settings.graphics || 'High';
    this.resolutionScale = settings.resolutionScale || 1.0;
    this.preset = GRAPHICS_PRESETS[this.presetName] || GRAPHICS_PRESETS.High;

    this._buildComposer();
    this.applyGraphicsSettings(this.presetName, this.resolutionScale);

    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
  }

  _buildComposer() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const rt = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      samples: 4,
    });
    this.composer = new EffectComposer(this.renderer, rt);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(this.renderPass);

    // Subtle, tight, high-threshold bloom exclusively for bright headlights, brake lights & neon signs (zero haze!)
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.14, 0.28, 1.45);
    this.composer.addPass(this.bloomPass);

    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);

    this.smaaPass = new SMAAPass();
    this.composer.addPass(this.smaaPass);
  }

  applyGraphicsSettings(presetName, resolutionScale = 1.0) {
    this.presetName = GRAPHICS_PRESETS[presetName] ? presetName : 'High';
    this.preset = GRAPHICS_PRESETS[this.presetName];
    this.resolutionScale = resolutionScale;

    this.renderer.shadowMap.enabled = this.preset.shadows;
    this.bloomPass.enabled = this.preset.bloom;
    this.smaaPass.enabled = this.preset.smaa;
    this.camera.far = Math.max(3400, this.preset.drawDistance + 1400);
    this.camera.updateProjectionMatrix();

    this.resize();
  }

  /** Bake PBR environment reflection cubemap from the sky/ground studio dome. */
  bakeEnvironment(envScene) {
    const rt = this.pmrem.fromScene(envScene, 0.02);
    if (this._envRT) this._envRT.dispose();
    this._envRT = rt;
    this.scene.environment = rt.texture;
  }

  resize() {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, this.preset.maxPixelRatio) * this.resolutionScale;

    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();

    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(w, h);
    this.bloomPass.resolution.set(w * dpr, h * dpr);
  }

  render() {
    this.renderer.info.reset();
    if (this.preset.bloom || this.preset.smaa) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  get drawCalls() {
    return this.renderer.info.render.calls;
  }

  get triangles() {
    return this.renderer.info.render.triangles;
  }

  dispose() {
    window.removeEventListener('resize', this._onResize);
    if (this._envRT) this._envRT.dispose();
    this.pmrem.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }
}
