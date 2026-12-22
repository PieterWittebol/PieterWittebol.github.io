<script lang="ts">
  import { onMount, onDestroy } from 'svelte';

  let { src, mtl, upAxis = 'Y' }: { src: string; mtl?: string; upAxis?: 'Y' | 'Z' } = $props();

  let container: HTMLDivElement;
  let loading = $state(true);
  let error = $state<string | null>(null);
  let spinning = $state(false); // auto-rotate state exposed to UI
  let touch = $state(false); // coarse pointer: different controls hint

  let animationId: number;
  let renderer: import('three').WebGLRenderer | null = null;
  let destroyed = false;
  // Svelte ignores a cleanup returned from an async onMount, so teardown lives here
  let cleanup: (() => void) | null = null;

  // Actions wired up after Three.js initialises
  let resetView = () => {};
  let zoomIn = () => {};
  let zoomOut = () => {};
  let toggleSpin = () => {};

  // Stops the initial wait-for-size observer if we're destroyed before layout settles
  let stopSizeWait: (() => void) | null = null;

  onDestroy(() => {
    destroyed = true;
    stopSizeWait?.();
  });

  onMount(async () => {
    try {
      // During Astro View Transitions the component can mount while the
      // container still has zero dimensions. Wait for a real layout before
      // initialising Three.js, otherwise the renderer is created at 0×0 and
      // nothing ever appears without a hard refresh.
      if (container.clientWidth === 0 || container.clientHeight === 0) {
        await new Promise<void>((resolve) => {
          const ro = new ResizeObserver((entries) => {
            if (entries[0].contentRect.width > 0 && entries[0].contentRect.height > 0) {
              stopSizeWait!();
            }
          });
          stopSizeWait = () => { ro.disconnect(); stopSizeWait = null; resolve(); };
          ro.observe(container);
        });
      }

      // Bail out if the component was unmounted (e.g. user navigated away
      // during a View Transition) before dimensions became available.
      if (destroyed || !container) return;

      const THREE = await import('three');
      const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
      const { MTLLoader } = await import('three/addons/loaders/MTLLoader.js');
      const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
      const { RoomEnvironment } = await import('three/addons/environments/RoomEnvironment.js');

      if (destroyed || !container) return;

      const width = container.clientWidth;
      const height = container.clientHeight;

      // Scene
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x14110f);

      // Camera
      const camera = new THREE.PerspectiveCamera(45, width / height, 0.01, 100000);
      camera.position.set(0, 0, 5);

      // Renderer
      renderer = new THREE.WebGLRenderer({ antialias: true });
      renderer.setSize(width, height);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.toneMapping = THREE.NeutralToneMapping; // keeps the wood's own colour
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFShadowMap;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      container.appendChild(renderer.domElement);

      // IBL: RoomEnvironment gives physically-correct ambient reflections on all materials
      const pmremGenerator = new THREE.PMREMGenerator(renderer);
      scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environmentIntensity = 0.38; // only a soft fill; the key light does the shaping
      pmremGenerator.dispose();

      // OrbitControls
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.05;
      controls.screenSpacePanning = true;
      controls.enablePan = true;
      // Right-click or middle-click to pan; left-click to rotate
      controls.mouseButtons = {
        LEFT: THREE.MOUSE.ROTATE,
        MIDDLE: THREE.MOUSE.PAN,
        RIGHT: THREE.MOUSE.PAN,
      };
      // One-finger rotate, two-finger pinch-zoom + drag-pan
      controls.touches = {
        ONE: THREE.TOUCH.ROTATE,
        TWO: THREE.TOUCH.DOLLY_PAN,
      };
      controls.autoRotateSpeed = 1.2;

      // Don't trap the page: the wheel zooms only after a click in the viewer, until the
      // mouse leaves, and a vertical swipe scrolls the page (OrbitControls sets 'none').
      const canvas = renderer.domElement;
      controls.enableZoom = false;
      canvas.style.touchAction = 'pan-y';
      // The browser passes on the first few pixels of a vertical swipe before it starts scrolling,
      // so touch keeps the current tilt; otherwise scrolling past would tip the model over.
      const lockTilt = (locked: boolean) => {
        controls.minPolarAngle = locked ? controls.getPolarAngle() : 0;
        controls.maxPolarAngle = locked ? controls.getPolarAngle() : Math.PI;
      };
      canvas.addEventListener('pointerdown', (e) => {
        controls.enableZoom = true;
        lockTilt(e.pointerType === 'touch');
      }, { capture: true });
      canvas.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') controls.enableZoom = false; });
      touch = window.matchMedia('(pointer: coarse)').matches;

      // Spin unless the visitor prefers less motion. Interaction pauses it, and it resumes
      // after 4 s only if the visitor hasn't switched it off.
      let wantsSpin = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const setSpin = (on: boolean) => { controls.autoRotate = on; spinning = on; };
      setSpin(wantsSpin);
      let resumeTimer: ReturnType<typeof setTimeout>;
      controls.addEventListener('start', () => {
        setSpin(false);
        clearTimeout(resumeTimer);
      });
      controls.addEventListener('end', () => {
        clearTimeout(resumeTimer);
        if (wantsSpin) resumeTimer = setTimeout(() => setSpin(true), 4000);
      });

      // Load MTL if a URL was provided alongside the OBJ
      let materials: import('three/addons/loaders/MTLLoader.js').MTLLoader.MaterialCreator | null = null;

      if (mtl) {
        try {
          const mtlLoader = new MTLLoader();
          materials = await new Promise<import('three/addons/loaders/MTLLoader.js').MTLLoader.MaterialCreator>(
            (resolve, reject) => mtlLoader.load(mtl, resolve, undefined, reject)
          );
          materials.preload();
        } catch {
          // MTL failed to load — fall back to warm wood material
        }
      }

      // Unmounted while the materials were downloading
      if (destroyed) { controls.dispose(); return; }

      const objLoader = new OBJLoader();
      if (materials) objLoader.setMaterials(materials);

      const object = await new Promise<THREE.Group>((resolve, reject) =>
        objLoader.load(src, resolve, undefined, reject)
      );

      // Unmounted while the model was downloading
      if (destroyed) { controls.dispose(); return; }

      // Correct axis convention: Fusion 360 exports Z-up, Three.js is Y-up
      if (upAxis === 'Z') {
        object.rotation.x = -Math.PI / 2;
        object.updateMatrixWorld(true);
      }

      // Fall back to a warm wood-tone material when no MTL was found
      if (!materials) {
        object.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            (child as THREE.Mesh).material = new THREE.MeshStandardMaterial({
              color: 0xb45309, // amber-700
              roughness: 0.75,
              metalness: 0.0,
            });
          }
        });
      }

      // Center model at origin and fit camera
      const box = new THREE.Box3().setFromObject(object);
      const center = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3());

      object.position.sub(center);
      // Upgrade all materials to MeshPhysicalMaterial with clearcoat (varnish/lacquer effect)
      object.traverse((child: import('three').Object3D) => {
        const mesh = child as import('three').Mesh;
        if (!mesh.isMesh) return;
        const prev = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const upgraded = prev.map((mat) => {
          const src = mat as import('three').MeshStandardMaterial;
          return new THREE.MeshPhysicalMaterial({
            map: src.map ?? null,
            color: src.color ?? new THREE.Color(0xb45309),
            roughness: src.roughness ?? 0.75,
            metalness: src.metalness ?? 0.0,
            normalMap: src.normalMap ?? null,
            clearcoat: 0.4,
            clearcoatRoughness: 0.25,
          });
        });
        mesh.material = upgraded.length === 1 ? upgraded[0] : upgraded;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        prev.forEach((m: import('three').Material) => m.dispose());
      });
      scene.add(object);

      const radius = size.length() / 2;

      // Warm key light with a shadow, and a dim cool rim to lift the far edges off the background
      const keyLight = new THREE.DirectionalLight(0xffe6bf, 3.3);
      keyLight.position.set(-radius * 0.8, radius * 2.2, radius * 1.8);
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(2048, 2048);
      keyLight.shadow.radius = 5;
      keyLight.shadow.normalBias = radius * 0.004;
      const shadowCam = keyLight.shadow.camera;
      shadowCam.left = shadowCam.bottom = -radius * 1.6;
      shadowCam.right = shadowCam.top = radius * 1.6;
      shadowCam.near = radius * 0.5;
      shadowCam.far = radius * 7;
      scene.add(keyLight);

      const rimLight = new THREE.DirectionalLight(0xa9bcd6, 0.3);
      rimLight.position.set(-radius * 2, radius, -radius * 2);
      scene.add(rimLight);

      // A pool of light on the floor, fading into the page, with the shadow on top of it
      const glow = document.createElement('canvas');
      glow.width = glow.height = 256;
      const ctx = glow.getContext('2d')!;
      const pool = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
      pool.addColorStop(0, 'rgba(74, 62, 54, 1)');
      pool.addColorStop(0.45, 'rgba(40, 34, 31, 0.9)'); // raised-2
      pool.addColorStop(1, 'rgba(20, 17, 15, 0)'); // surface
      ctx.fillStyle = pool;
      ctx.fillRect(0, 0, 256, 256);
      const glowMap = new THREE.CanvasTexture(glow);
      glowMap.colorSpace = THREE.SRGBColorSpace;
      const disc = new THREE.CircleGeometry(radius * 1.9, 64);
      const floor = new THREE.Mesh(disc, new THREE.MeshBasicMaterial({ map: glowMap, transparent: true, depthWrite: false, toneMapped: false }));
      const shadow = new THREE.Mesh(disc, new THREE.ShadowMaterial({ opacity: 0.6, depthWrite: false }));
      shadow.receiveShadow = true;
      floor.renderOrder = -2;
      shadow.renderOrder = -1;
      for (const plane of [floor, shadow]) {
        plane.rotation.x = -Math.PI / 2;
        plane.position.y = -size.y / 2 - radius * 0.002;
        scene.add(plane);
      }

      // Nothing in the scene moves, only the camera, so one shadow render is enough
      renderer.shadowMap.autoUpdate = false;
      renderer.shadowMap.needsUpdate = true;

      // Closest distance at which the model stays in frame through a full turn: a turn sweeps
      // a cylinder, so every point on its two rims has to fit both fields of view.
      const viewDir = new THREE.Vector3(0.6, 0.35, 0.8).normalize();
      const fitDistance = () => {
        const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * 0.88;
        const tanH = tanV * camera.aspect;
        const right = new THREE.Vector3().crossVectors(camera.up, viewDir).normalize();
        const up = new THREE.Vector3().crossVectors(viewDir, right);
        const sweep = Math.hypot(size.x, size.z) / 2;
        let distance = 0;
        for (let i = 0; i < 64; i++) {
          const angle = (i / 32) * Math.PI;
          const rim = new THREE.Vector3(Math.cos(angle) * sweep, ((i % 2) - 0.5) * size.y, Math.sin(angle) * sweep);
          const depth = rim.dot(viewDir);
          distance = Math.max(distance, depth + Math.abs(rim.dot(right)) / tanH, depth + Math.abs(rim.dot(up)) / tanV);
        }
        return distance;
      };
      let fit = 0;
      const applyFit = () => {
        fit = fitDistance();
        controls.minDistance = fit * 0.3;
        controls.maxDistance = fit * 3;
        camera.near = fit / 100;
        camera.far = fit * 10;
        camera.updateProjectionMatrix();
      };
      const frame = () => {
        // Without damping, update() drops whatever motion a drag left behind
        controls.enableDamping = false;
        lockTilt(false);
        controls.update();
        applyFit();
        controls.target.set(0, 0, 0);
        camera.position.copy(viewDir).multiplyScalar(fit);
        controls.update();
        controls.enableDamping = true;
      };
      frame();

      loading = false;

      // Button actions
      resetView = () => {
        frame();
      };
      const zoom = (factor: number) => {
        camera.position.sub(controls.target).multiplyScalar(factor).add(controls.target);
        controls.update();
      };
      zoomIn = () => zoom(0.8);
      zoomOut = () => zoom(1.25);
      toggleSpin = () => {
        wantsSpin = !spinning;
        setSpin(wantsSpin);
        clearTimeout(resumeTimer);
      };

      // Resize observer
      const resizeObserver = new ResizeObserver(() => {
        const w = container.clientWidth;
        const h = container.clientHeight;
        camera.aspect = w / h;
        renderer!.setSize(w, h);
        // Keep the visitor's angle and zoom, scaled to the new shape of the stage
        const before = fit;
        applyFit();
        camera.position.sub(controls.target).multiplyScalar(fit / before).add(controls.target);
        controls.update();
      });
      resizeObserver.observe(container);

      // Render loop
      const animate = () => {
        animationId = requestAnimationFrame(animate);
        controls.update();
        renderer!.render(scene, camera);
      };
      animate();

      cleanup = () => {
        clearTimeout(resumeTimer);
        resizeObserver.disconnect();
        controls.dispose();
      };
    } catch (e) {
      console.error('[ModelViewer]', e);
      error = 'Could not load the 3D model.';
      loading = false;
    }
  });

  onDestroy(() => {
    cleanup?.();
    if (animationId) cancelAnimationFrame(animationId);
    if (renderer) renderer.dispose();
  });
</script>

<div class="relative w-full aspect-square sm:aspect-video rounded-lg overflow-hidden border border-line shadow-md">
  <!-- Three.js mounts its canvas here -->
  <div bind:this={container} class="w-full h-full"></div>

  <!-- Loading overlay -->
  {#if loading && !error}
    <div class="absolute inset-0 flex flex-col items-center justify-center bg-surface">
      <div class="w-9 h-9 rounded-full border-2 border-line border-t-amber-500 animate-spin mb-3"></div>
      <p class="text-sm text-ink-faint tracking-wide">Loading model…</p>
    </div>
  {/if}

  <!-- Error state -->
  {#if error}
    <div class="absolute inset-0 flex items-center justify-center bg-surface">
      <p class="text-sm text-ink-faint">{error}</p>
    </div>
  {/if}

  <!-- Control buttons -->
  {#if !loading && !error}
    <div class="absolute top-3 right-3 flex flex-col gap-1.5">
      <!-- Zoom in -->
      <button
        onclick={zoomIn}
        title="Zoom in"
        aria-label="Zoom in"
        class="w-8 h-8 flex items-center justify-center rounded bg-raised/80 border border-line text-ink-muted hover:text-amber-300 hover:border-amber-700 shadow-sm transition-colors backdrop-blur-sm"
      >
        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/>
        </svg>
      </button>
      <!-- Zoom out -->
      <button
        onclick={zoomOut}
        title="Zoom out"
        aria-label="Zoom out"
        class="w-8 h-8 flex items-center justify-center rounded bg-raised/80 border border-line text-ink-muted hover:text-amber-300 hover:border-amber-700 shadow-sm transition-colors backdrop-blur-sm"
      >
        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="8" y1="11" x2="14" y2="11"/>
        </svg>
      </button>
      <!-- Reset view -->
      <button
        onclick={resetView}
        title="Reset view"
        aria-label="Reset view"
        class="w-8 h-8 flex items-center justify-center rounded bg-raised/80 border border-line text-ink-muted hover:text-amber-300 hover:border-amber-700 shadow-sm transition-colors backdrop-blur-sm"
      >
        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>
        </svg>
      </button>
      <!-- Toggle auto-rotate -->
      <button
        onclick={toggleSpin}
        title={spinning ? 'Pause rotation' : 'Resume rotation'}
        aria-label={spinning ? 'Pause rotation' : 'Resume rotation'}
        class="w-8 h-8 flex items-center justify-center rounded border shadow-sm transition-colors backdrop-blur-sm
          {spinning
            ? 'bg-raised-2 border-amber-700 text-amber-300'
            : 'bg-raised/80 border-line text-ink-muted hover:text-amber-300 hover:border-amber-700'}"
      >
        {#if spinning}
          <!-- Pause icon -->
          <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>
          </svg>
        {:else}
          <!-- Play icon -->
          <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <polygon points="5 3 19 12 5 21 5 3"/>
          </svg>
        {/if}
      </button>
    </div>

    <!-- Controls hint -->
    <p data-viewer-hint class="absolute bottom-2 right-3 text-xs text-ink-faint select-none pointer-events-none">
      {touch ? 'Swipe sideways to rotate · Pinch to zoom' : 'Drag to rotate · Click, then scroll to zoom'}
    </p>
  {/if}
</div>
