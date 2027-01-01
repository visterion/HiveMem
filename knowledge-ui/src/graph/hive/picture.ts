/** From the scene to the screen: smooth edges, glow, and one last pass. */
import {
  type Camera, HalfFloatType, type Material, type Scene, Vector2, type WebGLRenderer, WebGLRenderTarget,
} from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { type Clock, finalMaterial } from './shaders'

const ACROSS = new Vector2(1, 0)
const DOWN = new Vector2(0, 1)

export class Picture {
  // The depth is not needed after drawing, and resolving it costs a tablet several milliseconds.
  private readonly target = new WebGLRenderTarget(2, 2, { type: HalfFloatType, samples: 4, resolveDepthBuffer: false })
  private readonly bloom = new UnrealBloomPass(new Vector2(256, 256), 0.3, 0.4, 0.8)
  private readonly quad = new FullScreenQuad()
  private readonly final: Material
  private readonly renderer: WebGLRenderer

  constructor(renderer: WebGLRenderer, clock: Clock) {
    this.renderer = renderer
    this.final = finalMaterial(this.target.texture, this.bloom.renderTargetsHorizontal[0]!.texture, clock)
  }

  /** In drawn pixels. */
  resize(width: number, height: number, samples: number): void {
    if (this.target.samples !== samples) {
      this.target.samples = samples
      this.target.dispose() // three only creates the buffers anew with the next frame
    }
    this.target.setSize(width, height)
    this.bloom.setSize(width / 2, height / 2)
  }

  /** Makes the shaders of everything in the scene ready, also of what is not visible yet. */
  compile(scene: Scene, camera: Camera): void {
    // For this target: shaders for the canvas itself would be different ones.
    this.renderer.setRenderTarget(this.target)
    this.renderer.compile(scene, camera)
    this.renderer.setRenderTarget(null)
  }

  draw(scene: Scene, camera: Camera): void {
    this.renderer.setRenderTarget(this.target)
    this.renderer.render(scene, camera)
    this.glow()
    this.pass(this.final, null)
  }

  dispose(): void {
    this.target.dispose()
    this.bloom.dispose()
    this.bloom.materialHighPassFilter.dispose() // forgotten by the pass itself
    this.final.dispose()
    this.quad.dispose()
  }

  private pass(material: Material, target: WebGLRenderTarget | null): void {
    this.quad.material = material
    this.renderer.setRenderTarget(target)
    this.quad.render(this.renderer)
  }

  /**
   * UnrealBloomPass.render without its last step, which would write the multisampled buffer a
   * second time; the final pass adds the result instead. It ends up in the first horizontal target.
   */
  private glow(): void {
    const b = this.bloom
    const bright = b.materialHighPassFilter.uniforms
    bright.tDiffuse!.value = this.target.texture
    bright.luminosityThreshold!.value = b.threshold
    this.pass(b.materialHighPassFilter, b.renderTargetBright)

    let source = b.renderTargetBright
    b.separableBlurMaterials.forEach((blur, i) => {
      const [horizontal, vertical] = [b.renderTargetsHorizontal[i]!, b.renderTargetsVertical[i]!]
      blur.uniforms.colorTexture!.value = source.texture
      blur.uniforms.direction!.value = ACROSS
      this.pass(blur, horizontal)
      blur.uniforms.colorTexture!.value = horizontal.texture
      blur.uniforms.direction!.value = DOWN
      this.pass(blur, vertical)
      source = vertical
    })

    const sum = b.compositeMaterial.uniforms
    sum.bloomStrength!.value = b.strength
    sum.bloomRadius!.value = b.radius
    this.pass(b.compositeMaterial, b.renderTargetsHorizontal[0]!)
  }
}
