import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * Asset manager wrapping Three.js GLTFLoader and TextureLoader with caching.
 * Supports loading external .glb/.gltf models when present while allowing procedural fallbacks.
 */
export class AssetManager {
  constructor() {
    this.gltfLoader = new GLTFLoader();
    this.textureLoader = new THREE.TextureLoader();
    this.models = new Map();
    this.textures = new Map();
  }

  async loadGLTF(url) {
    if (this.models.has(url)) return this.models.get(url).clone(true);
    const gltf = await this.gltfLoader.loadAsync(url);
    this.models.set(url, gltf.scene);
    return gltf.scene.clone(true);
  }

  async loadTexture(url, srgb = true) {
    if (this.textures.has(url)) return this.textures.get(url);
    const tex = await this.textureLoader.loadAsync(url);
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    this.textures.set(url, tex);
    return tex;
  }
}

export const assetManager = new AssetManager();
