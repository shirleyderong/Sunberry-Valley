(() => {
  'use strict';

  // ==========================================================================
  // SHARED CONSTANTS (Aligned with server.js)
  // ==========================================================================
  const TILE_SIZE = 48; // 16x16 procedural pixel art scaled 3x
  const PIXEL_SCALE = 3;
  const MAP_COLS = 28;
  const MAP_ROWS = 20;
  const WORLD_WIDTH = MAP_COLS * TILE_SIZE;
  const WORLD_HEIGHT = MAP_ROWS * TILE_SIZE;
  const MOVE_SPEED = 185; // px/sec
  const NETWORK_SEND_INTERVAL_MS = 50; // 20 Hz movement updates

  const SEED_ORDER = ['parsnip', 'strawberry', 'starfruit'];
  const SEED_LABELS = {
    parsnip: 'Parsnip',
    strawberry: 'Strawberry',
    starfruit: 'Starfruit'
  };

  const EMOTE_ICONS = {
    wave: '👋',
    heart: '❤️',
    exclaim: '❗',
    star: '⭐'
  };

  // ==========================================================================
  // CLIENT UI & MULTIPLAYER SESSION STATE
  // ==========================================================================
  const clientState = {
    joined: false,
    selfId: null,
    selectedColor: '#e05a47',
    selectedAvatar: 'strawhat',
    activeTool: 'hoe',
    activeSeed: 'parsnip',
    waterCharges: 12,
    maxWaterCharges: 12,
    basket: { parsnip: 0, strawberry: 0, starfruit: 0 },
    cropsCarried: 0,
    economy: { sharedGold: 100, cropsHarvested: 0, cropsShipped: 0 },
    worldTime: { dayNumber: 1, timeOfDay: 0.28 },
    lastTimeSyncAt: performance.now(),
    initialSnapshot: null
  };

  // Socket.io connection
  const socket = io();
  let activeScene = null;

  // ==========================================================================
  // DETERMINISTIC MAP HELPERS (Matches server.js)
  // ==========================================================================
  function isPondTile(col, row) {
    return col >= 3 && col <= 6 && row >= 11 && row <= 15;
  }

  function isCabinObstacle(col, row) {
    return col >= 11 && col <= 15 && row >= 1 && row <= 3;
  }

  function isShippingBinTile(col, row) {
    return (col === 18 || col === 19) && row === 3;
  }

  function isPathTile(col, row) {
    if (col === 13 && row >= 4 && row <= 6) return true;
    if (row === 5 && col >= 7 && col <= 19) return true;
    if (col === 7 && row >= 5 && row <= 13) return true;
    if ((col === 18 || col === 19) && row === 4) return true;
    return false;
  }

  function isBorderObstacle(col, row) {
    return col === 0 || row === 0 || col === MAP_COLS - 1 || row === MAP_ROWS - 1;
  }

  function isCornerTree(col, row) {
    return (
      (col <= 3 && row <= 3) ||
      (col >= MAP_COLS - 4 && row <= 3) ||
      (col <= 2 && row >= MAP_ROWS - 3) ||
      (col >= MAP_COLS - 4 && row >= MAP_ROWS - 4)
    );
  }

  function isSolidTile(col, row) {
    if (col < 0 || col >= MAP_COLS || row < 0 || row >= MAP_ROWS) return true;
    if (isBorderObstacle(col, row)) return true;
    if (isPondTile(col, row)) return true;
    if (isCabinObstacle(col, row)) return true;
    if (isShippingBinTile(col, row)) return true;
    if (isCornerTree(col, row)) return true;
    return false;
  }

  function isFarmableTile(col, row) {
    if (col < 2 || col >= MAP_COLS - 2 || row < 2 || row >= MAP_ROWS - 2) return false;
    if (isPondTile(col, row)) return false;
    if (isCabinObstacle(col, row)) return false;
    if (isShippingBinTile(col, row)) return false;
    if (isPathTile(col, row)) return false;
    if (isCornerTree(col, row)) return false;
    if (row <= 4 && col >= 10 && col <= 20) return false;
    return true;
  }

  function isPrimePlotTile(col, row) {
    return col >= 9 && col <= 21 && row >= 7 && row <= 16;
  }

  function isNearShippingBin(col, row) {
    return col >= 17 && col <= 20 && row >= 2 && row <= 5;
  }

  // ==========================================================================
  // PROCEDURAL PIXEL-ART DRAWING HELPERS
  // ==========================================================================
  function shadeHex(hex, percent) {
    const num = parseInt(hex.replace('#', ''), 16);
    const amt = Math.round(2.55 * percent);
    const r = Math.max(0, Math.min(255, (num >> 16) + amt));
    const g = Math.max(0, Math.min(255, ((num >> 8) & 0x00ff) + amt));
    const b = Math.max(0, Math.min(255, (num & 0x0000ff) + amt));
    return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
  }

  function drawFarmerPixelArt(ctx, color, avatar, dir = 'down', walkFrame = 0) {
    const shirt = color;
    const shirtDark = shadeHex(color, -24);
    const overalls = '#2c4c7e';
    const overallsDark = '#1d3458';
    const skin = '#f7c99b';
    const skinShadow = '#dfb082';
    const boots = '#4e2c14';

    ctx.clearRect(0, 0, 16, 20);

    // Leg offset for walk animation
    const leftLegY = walkFrame === 1 ? 15 : 16;
    const rightLegY = walkFrame === 2 ? 15 : 16;

    // Boots & legs
    ctx.fillStyle = overallsDark;
    ctx.fillRect(5, 14, 2, 3);
    ctx.fillRect(9, 14, 2, 3);
    ctx.fillStyle = boots;
    ctx.fillRect(5, leftLegY + 1, 2, 2);
    ctx.fillRect(9, rightLegY + 1, 2, 2);

    // Torso: Shirt + Overalls
    ctx.fillStyle = shirt;
    ctx.fillRect(4, 9, 8, 5);
    ctx.fillStyle = overalls;
    ctx.fillRect(5, 11, 6, 4);
    ctx.fillRect(5, 9, 1, 2);
    ctx.fillRect(10, 9, 1, 2);

    // Slight arm swing
    const armOffsetL = walkFrame === 1 ? -1 : walkFrame === 2 ? 1 : 0;
    const armOffsetR = -armOffsetL;
    ctx.fillStyle = shirtDark;
    ctx.fillRect(3, 9 + armOffsetL, 1, 4);
    ctx.fillRect(12, 9 + armOffsetR, 1, 4);
    ctx.fillStyle = skin;
    ctx.fillRect(3, 12 + armOffsetL, 1, 1);
    ctx.fillRect(12, 12 + armOffsetR, 1, 1);

    // Head
    ctx.fillStyle = skin;
    ctx.fillRect(4, 4, 8, 5);
    ctx.fillStyle = skinShadow;
    ctx.fillRect(4, 8, 8, 1);

    // Facial features based on facing direction
    ctx.fillStyle = '#29180c';
    if (dir === 'down') {
      ctx.fillRect(5, 6, 1, 2);
      ctx.fillRect(10, 6, 1, 2);
    } else if (dir === 'left') {
      ctx.fillRect(5, 6, 1, 2);
    } else if (dir === 'right') {
      ctx.fillRect(10, 6, 1, 2);
    } else {
      // 'up' back of hair
      ctx.fillStyle = '#5c3419';
      ctx.fillRect(4, 4, 8, 4);
    }

    // Hat / Hair Avatar Styles
    if (avatar === 'strawhat') {
      ctx.fillStyle = '#eab308';
      ctx.fillRect(2, 3, 12, 2);
      ctx.fillStyle = '#facc15';
      ctx.fillRect(4, 1, 8, 2);
      ctx.fillStyle = '#dc2626';
      ctx.fillRect(4, 3, 8, 1);
    } else if (avatar === 'bandana') {
      ctx.fillStyle = '#5c3419';
      ctx.fillRect(4, 3, 8, 2);
      ctx.fillStyle = '#dc2626';
      ctx.fillRect(4, 2, 8, 2);
      if (dir === 'left' || dir === 'up') {
        ctx.fillRect(12, 3, 2, 2);
      } else {
        ctx.fillRect(2, 3, 2, 2);
      }
    } else if (avatar === 'sunhat') {
      ctx.fillStyle = '#f3e8ff';
      ctx.fillRect(2, 3, 12, 2);
      ctx.fillStyle = '#e9d5ff';
      ctx.fillRect(4, 1, 8, 2);
      ctx.fillStyle = '#9333ea';
      ctx.fillRect(4, 3, 8, 1);
    } else {
      // Classic cozy hair
      ctx.fillStyle = '#6b3a19';
      ctx.fillRect(4, 2, 8, 2);
      ctx.fillRect(3, 3, 2, 3);
      ctx.fillRect(11, 3, 2, 3);
    }
  }

  /**
   * Draw 16x16 pixel-art tool icons for HUD hotbar & in-hand indicators
   */
  function drawToolIconPixelArt(ctx, tool, seedType = 'parsnip') {
    ctx.clearRect(0, 0, 16, 16);

    if (tool === 'hoe') {
      // Wooden handle diagonal + steel hoe blade
      ctx.fillStyle = '#854d0e';
      for (let i = 0; i < 9; i++) {
        ctx.fillRect(3 + i, 12 - i, 2, 2);
      }
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(9, 2, 5, 2);
      ctx.fillRect(12, 4, 2, 4);
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(10, 3, 3, 1);
    } else if (tool === 'seed') {
      // Seed packet pouch
      ctx.fillStyle = '#fef3c7';
      ctx.fillRect(3, 2, 10, 12);
      ctx.fillStyle = '#d97706';
      ctx.fillRect(3, 2, 10, 2);
      ctx.fillRect(3, 13, 10, 1);
      const accent =
        seedType === 'strawberry'
          ? '#ef4444'
          : seedType === 'starfruit'
          ? '#eab308'
          : '#22c55e';
      ctx.fillStyle = accent;
      ctx.fillRect(6, 6, 4, 4);
      ctx.fillStyle = '#15803d';
      ctx.fillRect(7, 5, 2, 1);
    } else if (tool === 'water') {
      // Blue metal watering can + spout
      ctx.fillStyle = '#0284c7';
      ctx.fillRect(4, 6, 8, 7);
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(5, 7, 6, 5);
      // Handle
      ctx.fillStyle = '#0369a1';
      ctx.fillRect(5, 3, 6, 1);
      ctx.fillRect(4, 4, 1, 3);
      ctx.fillRect(11, 4, 1, 3);
      // Spout
      ctx.fillStyle = '#7dd3fc';
      ctx.fillRect(12, 7, 2, 2);
      ctx.fillRect(13, 5, 2, 2);
    } else if (tool === 'harvest') {
      // Curved silver scythe
      ctx.fillStyle = '#854d0e';
      for (let i = 0; i < 10; i++) {
        ctx.fillRect(3 + Math.floor(i * 0.7), 13 - i, 2, 2);
      }
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(5, 2, 7, 2);
      ctx.fillRect(3, 3, 3, 2);
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(5, 4, 6, 1);
    }
  }

  // ==========================================================================
  // CUSTOM WEBGL POST-FX SHADER PIPELINE (DAY/NIGHT ATMOSPHERE)
  // ==========================================================================
  let DayNightPostFX = null;
  if (
    typeof Phaser !== 'undefined' &&
    Phaser.Renderer &&
    Phaser.Renderer.WebGL &&
    Phaser.Renderer.WebGL.Pipelines &&
    Phaser.Renderer.WebGL.Pipelines.PostFXPipeline
  ) {
    DayNightPostFX = class extends Phaser.Renderer.WebGL.Pipelines.PostFXPipeline {
      constructor(game) {
        super({
          game,
          name: 'DayNightPostFX',
          fragShader: `
            precision mediump float;
            uniform sampler2D uMainSampler;
            uniform vec3 uAmbientTint;
            uniform float uNightFactor;
            varying vec2 outTexCoord;

            void main() {
              vec4 texel = texture2D(uMainSampler, outTexCoord);
              vec3 lit = texel.rgb * uAmbientTint;

              // Subtle atmospheric vignette that deepens softly at night
              vec2 centered = outTexCoord - 0.5;
              float distSq = dot(centered, centered);
              float vignette = 1.0 - distSq * (0.22 + uNightFactor * 0.45);
              lit *= clamp(vignette, 0.48, 1.0);

              gl_FragColor = vec4(lit, texel.a);
            }
          `
        });
        this.ambientTint = [1.0, 1.0, 1.0];
        this.nightFactor = 0.0;
      }

      onPreRender() {
        this.set3f(
          'uAmbientTint',
          this.ambientTint[0],
          this.ambientTint[1],
          this.ambientTint[2]
        );
        this.set1f('uNightFactor', this.nightFactor);
      }
    };
  }

  // ==========================================================================
  // MAIN PHASER 3 WEBGL SCENE
  // ==========================================================================
  class FarmScene extends Phaser.Scene {
    constructor() {
      super({ key: 'FarmScene' });
      this.playerEntities = new Map(); // id -> container bundle
      this.farmTileSprites = new Map(); // "col,row" -> { soilSprite, cropSprite, data }
      this.waterSprites = [];
      this.lanternGlows = [];
      this.fireflies = [];
      this.lastMoveEmitTime = 0;
      this.lastSentState = { x: 0, y: 0, dir: 'down', moving: false, tool: 'hoe' };
      this.pointerTile = { col: 12, row: 7, active: false };
      this.dayNightShader = null;
    }

    create() {
      activeScene = this;

      this.verifyWebGLRenderer();

      this.generateProceduralTextures();

      this.buildWorldMap();

      this.setupParticles();

      this.setupLightingAndAtmosphere();

      this.setupCameraAndInput();

      if (clientState.initialSnapshot) {
        this.applyWorldSnapshot(clientState.initialSnapshot);
      }
    }

    verifyWebGLRenderer() {
      const renderer = this.sys.game.renderer;
      const badgeEl = document.getElementById('renderer-badge');
      const badgeTextEl = document.getElementById('renderer-text');

      if (!renderer || renderer.type !== Phaser.WEBGL || !renderer.gl) {
        console.error('[Lab 4 WebGL Verification] FAILED: WebGL context unavailable!');
        badgeEl.classList.add('error');
        badgeTextEl.textContent = 'Renderer: WebGL Unavailable';
        return;
      }

      const gl = renderer.gl;
      const isWebGL2 =
        typeof WebGL2RenderingContext !== 'undefined' &&
        gl instanceof WebGL2RenderingContext;
      const label = isWebGL2 ? 'WebGL2' : 'WebGL';
      const glVersion = gl.getParameter(gl.VERSION) || label;

      let gpuInfo = '';
      const debugExt = gl.getExtension('WEBGL_debug_renderer_info');
      if (debugExt) {
        gpuInfo = gl.getParameter(debugExt.UNMASKED_RENDERER_WEBGL) || '';
      }

      console.info(
        `%c[Lab 4 WebGL Verification] Active Renderer: ${label} | ${glVersion}${
          gpuInfo ? ' | GPU: ' + gpuInfo : ''
        }`,
        'background:#14532d;color:#dcfce7;padding:4px 8px;border-radius:4px;font-weight:bold;'
      );

      badgeEl.classList.remove('error');
      badgeEl.classList.add('ok');
      badgeTextEl.textContent = `Renderer: ${label}`;
      if (gpuInfo) {
        badgeEl.title = `${glVersion} — ${gpuInfo}`;
      }
    }

    createPixelTexture(key, width, height, drawFn) {
      if (this.textures.exists(key)) return;
      const canvasTex = this.textures.createCanvas(key, width, height);
      const ctx = canvasTex.context || canvasTex.getContext();
      ctx.imageSmoothingEnabled = false;
      drawFn(ctx, width, height);
      canvasTex.refresh();
    }

    generateProceduralTextures() {
      // Grass variants (16x16)
      const grassPalettes = [
        { base: '#5aa049', blade: '#4c8c3d', hi: '#70b85d' },
        { base: '#569b46', blade: '#468338', hi: '#6cb359' },
        { base: '#5ea44d', blade: '#4e8e3f', hi: '#76bf62' }
      ];

      grassPalettes.forEach((pal, idx) => {
        this.createPixelTexture(`grass_${idx}`, 16, 16, (ctx) => {
          ctx.fillStyle = pal.base;
          ctx.fillRect(0, 0, 16, 16);
          ctx.fillStyle = pal.blade;
          ctx.fillRect(2, 4, 1, 2);
          ctx.fillRect(11, 10, 1, 2);
          ctx.fillRect(7, 13, 1, 2);
          ctx.fillStyle = pal.hi;
          ctx.fillRect(3, 3, 1, 1);
          ctx.fillRect(12, 9, 1, 1);
        });
      });

      // Wildflower grass
      this.createPixelTexture('grass_flower', 16, 16, (ctx) => {
        ctx.fillStyle = '#5aa049';
        ctx.fillRect(0, 0, 16, 16);
        ctx.fillStyle = '#468338';
        ctx.fillRect(4, 6, 1, 2);
        ctx.fillRect(11, 12, 1, 2);
        // Tiny pixel daisy
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(4, 4, 2, 2);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(3, 4, 1, 1);
        ctx.fillRect(6, 4, 1, 1);
        ctx.fillRect(4, 3, 1, 1);
        ctx.fillRect(4, 6, 1, 1);
        // Second pink blossom
        ctx.fillStyle = '#fbcfe8';
        ctx.fillRect(11, 10, 2, 2);
      });

      // Prime fertile meadow plot tile (subtle warm border tint so plot will stand out)
      this.createPixelTexture('fertile_plot', 16, 16, (ctx) => {
        ctx.fillStyle = '#68ab4c';
        ctx.fillRect(0, 0, 16, 16);
        ctx.fillStyle = '#5b9840';
        ctx.fillRect(0, 0, 16, 1);
        ctx.fillRect(0, 0, 1, 16);
        ctx.fillStyle = '#7bc05c';
        ctx.fillRect(5, 6, 1, 2);
        ctx.fillRect(11, 11, 1, 2);
      });

      // Dirt path (16x16)
      this.createPixelTexture('path_dirt', 16, 16, (ctx) => {
        ctx.fillStyle = '#c89d66';
        ctx.fillRect(0, 0, 16, 16);
        ctx.fillStyle = '#b58952';
        ctx.fillRect(2, 2, 2, 1);
        ctx.fillRect(10, 6, 2, 2);
        ctx.fillRect(5, 12, 3, 1);
        ctx.fillStyle = '#dab37e';
        ctx.fillRect(7, 3, 2, 1);
        ctx.fillRect(12, 13, 2, 1);
      });

      // Tilled Soil (Dry)
      this.createPixelTexture('soil_tilled', 16, 16, (ctx) => {
        ctx.fillStyle = '#8b5a2b';
        ctx.fillRect(0, 0, 16, 16);
        ctx.fillStyle = '#6e441d';
        ctx.fillRect(1, 1, 14, 14);
        // Furrow ridges
        ctx.fillStyle = '#9c6836';
        for (let y = 3; y <= 12; y += 3) {
          ctx.fillRect(2, y, 12, 2);
        }
        ctx.fillStyle = '#593616';
        for (let y = 5; y <= 14; y += 3) {
          ctx.fillRect(2, y, 12, 1);
        }
      });

      // Watered Tilled Soil (Visually darkened rich wet earth)
      this.createPixelTexture('soil_watered', 16, 16, (ctx) => {
        ctx.fillStyle = '#4a2c14';
        ctx.fillRect(0, 0, 16, 16);
        ctx.fillStyle = '#381f0c';
        ctx.fillRect(1, 1, 14, 14);
        ctx.fillStyle = '#59371b';
        for (let y = 3; y <= 12; y += 3) {
          ctx.fillRect(2, y, 12, 2);
        }
        // Subtle damp moisture glints
        ctx.fillStyle = '#6e4b2a';
        ctx.fillRect(4, 4, 2, 1);
        ctx.fillRect(10, 10, 2, 1);
      });

      // Pond Water Frames (Animated shimmer)
      [0, 1].forEach((frame) => {
        this.createPixelTexture(`water_${frame}`, 16, 16, (ctx) => {
          ctx.fillStyle = '#1d78b5';
          ctx.fillRect(0, 0, 16, 16);
          ctx.fillStyle = '#2992d4';
          ctx.fillRect(1, 2, 14, 12);
          ctx.fillStyle = '#7dd3fc';
          const shift = frame * 3;
          ctx.fillRect((2 + shift) % 12, 4, 4, 1);
          ctx.fillRect((8 - shift + 12) % 12, 11, 4, 1);
        });
      });

      // Lily pad overlay for pond charm
      this.createPixelTexture('lilypad', 16, 16, (ctx) => {
        ctx.fillStyle = '#22c55e';
        ctx.fillRect(4, 5, 8, 6);
        ctx.fillRect(5, 4, 6, 8);
        ctx.clearRect(10, 7, 3, 2);
        ctx.fillStyle = '#fbcfe8';
        ctx.fillRect(6, 6, 2, 2);
      });

      // Pine / Orchard Tree (16x22)
      this.createPixelTexture('tree_pine', 16, 22, (ctx) => {
        // Trunk
        ctx.fillStyle = '#6b3e1b';
        ctx.fillRect(6, 15, 4, 6);
        // Layered canopy
        ctx.fillStyle = '#1e5631';
        ctx.fillRect(2, 11, 12, 5);
        ctx.fillRect(3, 7, 10, 5);
        ctx.fillRect(5, 3, 6, 5);
        ctx.fillStyle = '#2e7d47';
        ctx.fillRect(3, 11, 10, 3);
        ctx.fillRect(4, 7, 8, 3);
        ctx.fillRect(6, 2, 4, 4);
      });

      // Cozy Farmhouse Cabin (80x48 pixels -> scaled 3x = 240x144, covers 5x3 tiles)
      this.createPixelTexture('cabin', 80, 48, (ctx) => {
        // Shingled gable roof
        ctx.fillStyle = '#7c2d12';
        ctx.fillRect(4, 4, 72, 20);
        ctx.fillStyle = '#9a3412';
        for (let y = 6; y < 22; y += 4) {
          ctx.fillRect(6, y, 68, 2);
        }
        // Chimney
        ctx.fillStyle = '#57534e';
        ctx.fillRect(58, 0, 10, 12);
        ctx.fillStyle = '#78716c';
        ctx.fillRect(57, 0, 12, 2);

        // Timber walls
        ctx.fillStyle = '#d9a066';
        ctx.fillRect(8, 24, 64, 20);
        ctx.fillStyle = '#b87d44';
        for (let y = 27; y < 44; y += 4) {
          ctx.fillRect(8, y, 64, 1);
        }

        // Front door
        ctx.fillStyle = '#5c2d16';
        ctx.fillRect(35, 29, 10, 15);
        ctx.fillStyle = '#fbbf24';
        ctx.fillRect(42, 36, 2, 2);

        // Glowing cozy windows
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(16, 29, 10, 9);
        ctx.fillRect(54, 29, 10, 9);
        ctx.fillStyle = '#7c471e';
        ctx.fillRect(20, 29, 2, 9);
        ctx.fillRect(16, 33, 10, 2);
        ctx.fillRect(58, 29, 2, 9);
        ctx.fillRect(54, 33, 10, 2);

        // Wooden front porch step
        ctx.fillStyle = '#8c5327';
        ctx.fillRect(31, 44, 18, 4);
      });

      // Iconic Wooden Shipping Bin (32x20 pixels -> scaled 3x = 96x60, covers 2x1 tiles)
      this.createPixelTexture('shipping_bin', 32, 20, (ctx) => {
        ctx.fillStyle = '#5c3317';
        ctx.fillRect(1, 3, 30, 16);
        // Planks
        ctx.fillStyle = '#9a5b25';
        ctx.fillRect(3, 5, 26, 12);
        ctx.fillStyle = '#b87333';
        ctx.fillRect(3, 3, 26, 4);
        // Iron bands
        ctx.fillStyle = '#475569';
        ctx.fillRect(6, 3, 3, 15);
        ctx.fillRect(23, 3, 3, 15);
        // Gold emblem on front
        ctx.fillStyle = '#facc15';
        ctx.fillRect(14, 9, 4, 4);
      });

      // Wooden Lantern Post (16x20)
      this.createPixelTexture('lantern_post', 16, 20, (ctx) => {
        ctx.fillStyle = '#5c3317';
        ctx.fillRect(7, 5, 2, 14);
        ctx.fillRect(7, 4, 5, 2);
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(10, 6, 3, 4);
        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(10, 10, 3, 1);
      });

      // Generate All 4 Growth Stages (0..3) for Parsnip, Strawberry, Starfruit
      this.generateCropTextures();

      // Generate Particle & WebGL Light Glow Textures
      this.createPixelTexture('px_dirt', 4, 4, (ctx) => {
        ctx.fillStyle = '#7c471e';
        ctx.fillRect(0, 0, 4, 4);
        ctx.fillStyle = '#a16207';
        ctx.fillRect(0, 0, 2, 2);
      });

      this.createPixelTexture('px_water', 4, 4, (ctx) => {
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(0, 0, 4, 4);
        ctx.fillStyle = '#bae6fd';
        ctx.fillRect(1, 1, 2, 2);
      });

      this.createPixelTexture('px_sparkle', 5, 5, (ctx) => {
        ctx.fillStyle = '#fde047';
        ctx.fillRect(2, 0, 1, 5);
        ctx.fillRect(0, 2, 5, 1);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(2, 2, 1, 1);
      });

      // Soft radial WebGL glow texture for additive lighting & fireflies
      this.createPixelTexture('light_glow', 64, 64, (ctx) => {
        const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
        grad.addColorStop(0, 'rgba(255, 232, 155, 0.95)');
        grad.addColorStop(0.45, 'rgba(251, 191, 36, 0.38)');
        grad.addColorStop(1, 'rgba(251, 191, 36, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 64, 64);
      });
    }

    generateCropTextures() {
      const crops = ['parsnip', 'strawberry', 'starfruit'];

      for (const type of crops) {
        // Stage 0: Planted Seeds
        this.createPixelTexture(`crop_${type}_0`, 16, 16, (ctx) => {
          ctx.fillStyle = '#fde68a';
          ctx.fillRect(4, 9, 2, 2);
          ctx.fillRect(9, 7, 2, 2);
          ctx.fillRect(7, 11, 2, 2);
        });

        // Stage 1: Fresh Green Sprout
        this.createPixelTexture(`crop_${type}_1`, 16, 16, (ctx) => {
          ctx.fillStyle = '#22c55e';
          ctx.fillRect(7, 9, 2, 5);
          ctx.fillStyle = '#4ade80';
          ctx.fillRect(5, 8, 2, 2);
          ctx.fillRect(9, 8, 2, 2);
        });

        // Stage 2: Leafy Growing Bush
        this.createPixelTexture(`crop_${type}_2`, 16, 16, (ctx) => {
          ctx.fillStyle = '#15803d';
          ctx.fillRect(4, 7, 8, 7);
          ctx.fillStyle = '#22c55e';
          ctx.fillRect(3, 6, 10, 5);
          ctx.fillStyle = '#86efac';
          ctx.fillRect(5, 5, 2, 2);
          ctx.fillRect(9, 5, 2, 2);
        });

        // Stage 3: Fully Grown Harvestable Crop!
        this.createPixelTexture(`crop_${type}_3`, 16, 18, (ctx) => {
          if (type === 'parsnip') {
            // Plump cream parsnip root peeking out + lush green plume
            ctx.fillStyle = '#16a34a';
            ctx.fillRect(4, 2, 8, 6);
            ctx.fillStyle = '#4ade80';
            ctx.fillRect(3, 1, 3, 4);
            ctx.fillRect(10, 1, 3, 4);
            ctx.fillStyle = '#fef3c7';
            ctx.fillRect(5, 8, 6, 6);
            ctx.fillRect(6, 14, 4, 2);
            ctx.fillStyle = '#fde68a';
            ctx.fillRect(6, 9, 4, 4);
          } else if (type === 'strawberry') {
            // Bush loaded with ruby-red strawberries
            ctx.fillStyle = '#15803d';
            ctx.fillRect(3, 4, 10, 10);
            ctx.fillStyle = '#22c55e';
            ctx.fillRect(4, 3, 8, 7);
            ctx.fillStyle = '#ef4444';
            ctx.fillRect(4, 9, 3, 4);
            ctx.fillRect(9, 8, 3, 4);
            ctx.fillRect(7, 12, 3, 3);
            ctx.fillStyle = '#fca5a5';
            ctx.fillRect(5, 10, 1, 1);
            ctx.fillRect(10, 9, 1, 1);
          } else if (type === 'starfruit') {
            // Golden glowing Starfruit with leafy crown
            ctx.fillStyle = '#15803d';
            ctx.fillRect(5, 3, 6, 4);
            ctx.fillStyle = '#f59e0b';
            ctx.fillRect(4, 7, 8, 8);
            ctx.fillStyle = '#fde047';
            ctx.fillRect(7, 5, 2, 11);
            ctx.fillRect(3, 9, 10, 3);
            ctx.fillRect(5, 7, 6, 6);
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(7, 9, 2, 2);
          }
        });
      }
    }

    ensureFarmerTextures(color, avatar) {
      const dirs = ['down', 'up', 'left', 'right'];
      for (const dir of dirs) {
        for (let frame = 0; frame <= 2; frame++) {
          const key = `farmer_${color}_${avatar}_${dir}_${frame}`;
          this.createPixelTexture(key, 16, 20, (ctx) => {
            drawFarmerPixelArt(ctx, color, avatar, dir, frame);
          });
        }
      }
    }

    buildWorldMap() {
      // Base terrain tiles
      for (let row = 0; row < MAP_ROWS; row++) {
        for (let col = 0; col < MAP_COLS; col++) {
          const cx = col * TILE_SIZE + TILE_SIZE / 2;
          const cy = row * TILE_SIZE + TILE_SIZE / 2;

          if (isPondTile(col, row)) {
            const water = this.add
              .image(cx, cy, (col + row) % 2 === 0 ? 'water_0' : 'water_1')
              .setScale(PIXEL_SCALE)
              .setDepth(1);
            this.waterSprites.push({ sprite: water, phase: (col + row) % 2 });

            if ((col === 4 && row === 12) || (col === 5 && row === 14)) {
              this.add
                .image(cx, cy, 'lilypad')
                .setScale(PIXEL_SCALE)
                .setDepth(2);
            }
            continue;
          }

          let tex = `grass_${(col * 7 + row * 13) % 3}`;
          if ((col * 11 + row * 5) % 17 === 0 && !isPrimePlotTile(col, row)) {
            tex = 'grass_flower';
          }
          if (isPrimePlotTile(col, row)) {
            tex = 'fertile_plot';
          }
          if (isPathTile(col, row)) {
            tex = 'path_dirt';
          }

          this.add.image(cx, cy, tex).setScale(PIXEL_SCALE).setDepth(0);

          // Perimeter & corner trees
          if (isBorderObstacle(col, row) || isCornerTree(col, row)) {
            this.add
              .image(cx, cy - 8, 'tree_pine')
              .setScale(PIXEL_SCALE)
              .setDepth(cy);
          }
        }
      }

      // Pond wooden rim accent
      const pondSignX = 5 * TILE_SIZE;
      const pondSignY = 10.6 * TILE_SIZE;
      this.createWorldLabel(pondSignX, pondSignY, '💧 Pond (Click to Refill)');

      // Cozy Farmhouse Cabin (cols 11..15, rows 1..3)
      const cabinX = 13.5 * TILE_SIZE;
      const cabinY = 2.4 * TILE_SIZE;
      this.add
        .image(cabinX, cabinY, 'cabin')
        .setScale(PIXEL_SCALE)
        .setDepth(3.5 * TILE_SIZE);

      // Shipping Bin (cols 18..19, row 3)
      const binX = 19 * TILE_SIZE;
      const binY = 3.5 * TILE_SIZE;
      this.shippingBinSprite = this.add
        .image(binX, binY, 'shipping_bin')
        .setScale(PIXEL_SCALE)
        .setDepth(4 * TILE_SIZE);

      this.createWorldLabel(binX, 2.35 * TILE_SIZE, '📦 Shipping Bin (Sell Crops)');

      // Cozy Farm Lanterns (emit WebGL additive warm light at dusk/night)
      const lanternCoords = [
        { col: 10, row: 4 },
        { col: 17, row: 4 },
        { col: 8, row: 11 },
        { col: 22, row: 11 }
      ];

      for (const pt of lanternCoords) {
        const lx = pt.col * TILE_SIZE + TILE_SIZE / 2;
        const ly = pt.row * TILE_SIZE + TILE_SIZE / 2;
        this.add
          .image(lx, ly - 6, 'lantern_post')
          .setScale(PIXEL_SCALE)
          .setDepth(ly);

        const glow = this.add
          .image(lx + 8, ly - 10, 'light_glow')
          .setScale(2.8)
          .setBlendMode(Phaser.BlendModes.ADD)
          .setAlpha(0.15)
          .setDepth(2000);
        this.lanternGlows.push(glow);
      }

      // Animate pond shimmer every 650ms
      this.time.addEvent({
        delay: 650,
        loop: true,
        callback: () => {
          for (const item of this.waterSprites) {
            item.phase = 1 - item.phase;
            item.sprite.setTexture(`water_${item.phase}`);
          }
        }
      });
    }

    createWorldLabel(x, y, text) {
      return this.add
        .text(x, y, text, {
          fontFamily: 'Trebuchet MS, sans-serif',
          fontSize: '12px',
          fontStyle: 'bold',
          color: '#fef3c7',
          backgroundColor: 'rgba(58, 32, 14, 0.82)',
          padding: { x: 7, y: 3 }
        })
        .setOrigin(0.5)
        .setDepth(1800);
    }

    setupParticles() {
      this.dirtEmitter = this.add
        .particles(0, 0, 'px_dirt', {
          speed: { min: 45, max: 130 },
          angle: { min: 200, max: 340 },
          scale: { start: 1.5, end: 0.4 },
          alpha: { start: 1, end: 0 },
          gravityY: 260,
          lifespan: 450,
          emitting: false
        })
        .setDepth(1600);

      this.waterEmitter = this.add
        .particles(0, 0, 'px_water', {
          speed: { min: 40, max: 115 },
          angle: { min: 210, max: 330 },
          scale: { start: 1.5, end: 0.3 },
          alpha: { start: 0.95, end: 0 },
          gravityY: 240,
          lifespan: 480,
          emitting: false
        })
        .setDepth(1600);

      this.sparkleEmitter = this.add
        .particles(0, 0, 'px_sparkle', {
          speed: { min: 35, max: 125 },
          angle: { min: 0, max: 360 },
          scale: { start: 1.8, end: 0.2 },
          alpha: { start: 1, end: 0 },
          lifespan: 620,
          blendMode: Phaser.BlendModes.ADD,
          emitting: false
        })
        .setDepth(1700);
    }

    setupLightingAndAtmosphere() {
      // Register & attach custom WebGL GLSL PostFXPipeline for day/night lighting
      const renderer = this.sys.game.renderer;
      if (DayNightPostFX && renderer && renderer.pipelines) {
        try {
          if (!renderer.pipelines.has('DayNightPostFX')) {
            renderer.pipelines.addPostPipeline('DayNightPostFX', DayNightPostFX);
          }
          this.cameras.main.setPostPipeline(DayNightPostFX);
          this.dayNightShader = this.cameras.main.getPostPipeline(DayNightPostFX);
        } catch (err) {
          console.warn('PostFX shader fallback to ambient overlay:', err);
        }
      }

      // Create subtle floating evening fireflies (WebGL ADD blend mode)
      for (let i = 0; i < 14; i++) {
        const fx = Phaser.Math.Between(3 * TILE_SIZE, (MAP_COLS - 4) * TILE_SIZE);
        const fy = Phaser.Math.Between(5 * TILE_SIZE, (MAP_ROWS - 3) * TILE_SIZE);
        const fly = this.add
          .image(fx, fy, 'light_glow')
          .setScale(0.45)
          .setBlendMode(Phaser.BlendModes.ADD)
          .setAlpha(0)
          .setDepth(1950);
        this.fireflies.push({
          sprite: fly,
          baseX: fx,
          baseY: fy,
          seed: i * 1.7
        });
      }
    }

    setupCameraAndInput() {
      this.cameras.main.setBounds(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
      this.cameras.main.centerOn(14 * TILE_SIZE, 9 * TILE_SIZE);

      // Crisp pixel-art tile selector reticle
      this.reticle = this.add.graphics().setDepth(1500);

      // Keyboard controls (WASD + Arrows + Action keys)
      this.cursors = this.input.keyboard.createCursorKeys();
      this.wasd = this.input.keyboard.addKeys({
        up: Phaser.Input.Keyboard.KeyCodes.W,
        down: Phaser.Input.Keyboard.KeyCodes.S,
        left: Phaser.Input.Keyboard.KeyCodes.A,
        right: Phaser.Input.Keyboard.KeyCodes.D,
        space: Phaser.Input.Keyboard.KeyCodes.SPACE,
        actionE: Phaser.Input.Keyboard.KeyCodes.E
      });

      // Prevent Phaser from capturing keys when typing in HTML inputs
      this.input.keyboard.disableGlobalCapture();

      // Track mouse tile hover
      this.input.on('pointermove', (pointer) => {
        const worldPt = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
        this.pointerTile.col = Math.floor(worldPt.x / TILE_SIZE);
        this.pointerTile.row = Math.floor(worldPt.y / TILE_SIZE);
        this.pointerTile.active = true;
      });

      // Left-click tile to perform active tool / interact with Pond or Shipping Bin
      this.input.on('pointerdown', (pointer) => {
        if (!clientState.joined) return;
        if (isTypingInInput()) return;

        const worldPt = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
        const col = Math.floor(worldPt.x / TILE_SIZE);
        const row = Math.floor(worldPt.y / TILE_SIZE);
        this.performFarmActionAt(col, row);
      });
    }

    // ========================================================================
    // WORLD & ENTITY SYNCHRONIZATION
    // ========================================================================
    applyWorldSnapshot(snapshot) {
      if (!snapshot) return;

      if (snapshot.economy) {
        updateEconomyHUD(snapshot.economy, false);
      }
      if (snapshot.worldTime) {
        clientState.worldTime = snapshot.worldTime;
        clientState.lastTimeSyncAt = performance.now();
      }

      // Sync all farmed tiles
      if (snapshot.farmTiles) {
        for (const [key, tile] of Object.entries(snapshot.farmTiles)) {
          this.upsertFarmTile(key, tile);
        }
      }

      // Sync all existing players (critical for late joiners!)
      if (snapshot.players) {
        const activeIds = new Set(Object.keys(snapshot.players));
        for (const [id, pData] of Object.entries(snapshot.players)) {
          this.upsertPlayerEntity(pData);
        }
        for (const existingId of this.playerEntities.keys()) {
          if (!activeIds.has(existingId)) {
            this.removePlayerEntity(existingId);
          }
        }
      }
    }

    upsertPlayerEntity(pData) {
      this.ensureFarmerTextures(pData.color, pData.avatar);

      let entity = this.playerEntities.get(pData.id);
      const isSelf = pData.id === clientState.selfId;

      if (!entity) {
        const container = this.add.container(pData.x, pData.y);

        // Ground shadow
        const shadow = this.add
          .ellipse(0, 22, 28, 11, 0x000000, 0.32);

        // Main pixel-art farmer sprite
        const texKey = `farmer_${pData.color}_${pData.avatar}_${pData.dir || 'down'}_0`;
        const sprite = this.add
          .image(0, 0, texKey)
          .setScale(PIXEL_SCALE);

        // Floating Name Tag above head
        const nameTag = this.add
          .text(0, -38, pData.name, {
            fontFamily: 'Trebuchet MS, sans-serif',
            fontSize: '12px',
            fontStyle: 'bold',
            color: isSelf ? '#fde047' : '#ffffff',
            backgroundColor: 'rgba(28, 18, 10, 0.78)',
            padding: { x: 6, y: 2 }
          })
          .setOrigin(0.5);

        // Subtle player lantern glow at night
        const nightAura = this.add
          .image(0, 0, 'light_glow')
          .setScale(2.1)
          .setBlendMode(Phaser.BlendModes.ADD)
          .setAlpha(0);

        container.add([shadow, nightAura, sprite, nameTag]);
        container.setDepth(pData.y);

        entity = {
          id: pData.id,
          name: pData.name,
          color: pData.color,
          avatar: pData.avatar,
          container,
          sprite,
          nameTag,
          nightAura,
          bubble: null,
          bubbleTimer: null,
          targetX: pData.x,
          targetY: pData.y,
          dir: pData.dir || 'down',
          moving: Boolean(pData.moving),
          tool: pData.tool || 'hoe',
          walkClock: 0
        };

        this.playerEntities.set(pData.id, entity);

        if (isSelf) {
          this.cameras.main.startFollow(container, true, 0.14, 0.14);
        }
      } else {
        entity.targetX = pData.x;
        entity.targetY = pData.y;
        entity.dir = pData.dir || entity.dir;
        entity.moving = Boolean(pData.moving);
        entity.tool = pData.tool || entity.tool;
        if (isSelf) {
          entity.nameTag.setColor('#fde047');
          this.cameras.main.startFollow(entity.container, true, 0.14, 0.14);
        }
      }

      return entity;
    }

    removePlayerEntity(playerId) {
      const entity = this.playerEntities.get(playerId);
      if (!entity) return;
      if (entity.bubbleTimer) entity.bubbleTimer.remove(false);
      entity.container.destroy(true);
      this.playerEntities.delete(playerId);
    }

    showPlayerBubble(playerId, content, durationMs = 2800) {
      const entity = this.playerEntities.get(playerId);
      if (!entity) return;

      if (entity.bubble) {
        entity.bubble.destroy();
        entity.bubble = null;
      }
      if (entity.bubbleTimer) {
        entity.bubbleTimer.remove(false);
      }

      const bubble = this.add
        .text(0, -62, content, {
          fontFamily: 'Trebuchet MS, sans-serif',
          fontSize: content.length <= 3 ? '20px' : '12px',
          fontStyle: 'bold',
          color: '#351d0c',
          backgroundColor: '#fffbeb',
          padding: { x: 8, y: 4 }
        })
        .setOrigin(0.5)
        .setScale(0.4);

      entity.container.add(bubble);
      entity.bubble = bubble;

      this.tweens.add({
        targets: bubble,
        scale: 1,
        y: -66,
        duration: 180,
        ease: 'Back.easeOut'
      });

      entity.bubbleTimer = this.time.delayedCall(durationMs, () => {
        if (entity.bubble) {
          entity.bubble.destroy();
          entity.bubble = null;
        }
      });
    }

    playToolSwingAnim(playerId) {
      const entity = this.playerEntities.get(playerId);
      if (!entity) return;

      this.tweens.add({
        targets: entity.sprite,
        scaleX: PIXEL_SCALE * 1.15,
        scaleY: PIXEL_SCALE * 0.86,
        yoyo: true,
        duration: 95
      });
    }

    upsertFarmTile(key, tileData, effect = null, extra = {}) {
      const cx = tileData.col * TILE_SIZE + TILE_SIZE / 2;
      const cy = tileData.row * TILE_SIZE + TILE_SIZE / 2;

      let entry = this.farmTileSprites.get(key);
      const soilTex = tileData.watered ? 'soil_watered' : 'soil_tilled';

      if (!entry) {
        const soilSprite = this.add
          .image(cx, cy, soilTex)
          .setScale(PIXEL_SCALE)
          .setDepth(3);
        entry = { soilSprite, cropSprite: null, ripeTween: null, data: tileData };
        this.farmTileSprites.set(key, entry);
      } else {
        entry.soilSprite.setTexture(soilTex);
        entry.data = tileData;
      }

      // Crop visual update
      if (tileData.crop) {
        const cropTex = `crop_${tileData.crop.type}_${tileData.crop.stage}`;
        if (!entry.cropSprite) {
          entry.cropSprite = this.add
            .image(cx, cy - 4, cropTex)
            .setScale(PIXEL_SCALE)
            .setDepth(4);
        } else {
          entry.cropSprite.setTexture(cropTex);
        }

        // Gentle bounce when crop grows or reaches harvestable stage 3
        if (effect === 'plant' || effect === 'grow' || effect === 'ripe') {
          entry.cropSprite.setScale(PIXEL_SCALE * 0.7);
          this.tweens.add({
            targets: entry.cropSprite,
            scale: PIXEL_SCALE,
            duration: 240,
            ease: 'Back.easeOut'
          });
        }

        if (tileData.crop.stage === 3 && !entry.ripeTween) {
          entry.ripeTween = this.tweens.add({
            targets: entry.cropSprite,
            y: cy - 8,
            yoyo: true,
            repeat: -1,
            duration: 700,
            ease: 'Sine.easeInOut'
          });
        }
      } else if (entry.cropSprite) {
        if (entry.ripeTween) {
          entry.ripeTween.stop();
          entry.ripeTween = null;
        }
        entry.cropSprite.destroy();
        entry.cropSprite = null;
      }

      // Trigger GPU Particle Effects!
      if (effect === 'till') {
        this.dirtEmitter.explode(14, cx, cy);
      } else if (effect === 'plant') {
        this.dirtEmitter.explode(7, cx, cy);
      } else if (effect === 'water') {
        this.waterEmitter.explode(16, cx, cy);
      } else if (effect === 'ripe') {
        this.sparkleEmitter.explode(10, cx, cy - 6);
        this.spawnFloatingText(cx, cy - 16, 'Ready!', '#fde047');
      } else if (effect === 'harvest') {
        this.sparkleEmitter.explode(20, cx, cy - 4);
        const bonusLabel = `+1 ${extra.cropName || 'Crop'} (+${extra.harvestBonus || 5}G)`;
        this.spawnFloatingText(cx, cy - 14, bonusLabel, '#4ade80');
      }
    }

    spawnFloatingText(x, y, message, color = '#fef08a') {
      const txt = this.add
        .text(x, y, message, {
          fontFamily: 'Trebuchet MS, sans-serif',
          fontSize: '13px',
          fontStyle: 'bold',
          color,
          stroke: '#291507',
          strokeThickness: 4
        })
        .setOrigin(0.5)
        .setDepth(2100);

      this.tweens.add({
        targets: txt,
        y: y - 34,
        alpha: 0,
        duration: 1150,
        ease: 'Cubic.easeOut',
        onComplete: () => txt.destroy()
      });
    }

    getFacingTile(entity) {
      const baseCol = Math.floor(entity.container.x / TILE_SIZE);
      const baseRow = Math.floor(entity.container.y / TILE_SIZE);
      if (entity.dir === 'up') return { col: baseCol, row: baseRow - 1 };
      if (entity.dir === 'down') return { col: baseCol, row: baseRow + 1 };
      if (entity.dir === 'left') return { col: baseCol - 1, row: baseRow };
      return { col: baseCol + 1, row: baseRow };
    }

    performFarmActionAt(col, row) {
      if (!clientState.joined || !clientState.selfId) return;
      const selfEntity = this.playerEntities.get(clientState.selfId);
      if (!selfEntity) return;

      // Face toward clicked tile
      const targetX = col * TILE_SIZE + TILE_SIZE / 2;
      const targetY = row * TILE_SIZE + TILE_SIZE / 2;
      const dx = targetX - selfEntity.container.x;
      const dy = targetY - selfEntity.container.y;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
        if (Math.abs(dx) > Math.abs(dy)) {
          selfEntity.dir = dx > 0 ? 'right' : 'left';
        } else {
          selfEntity.dir = dy > 0 ? 'down' : 'up';
        }
      }

      this.playToolSwingAnim(clientState.selfId);

      socket.emit('farmAction', {
        col,
        row,
        tool: clientState.activeTool,
        seedType: clientState.activeSeed,
        interactBin: isShippingBinTile(col, row)
      });
    }

    canMoveTo(worldX, worldY) {
      // Check bounding box around farmer's feet
      const halfW = 11;
      const footTop = 4;
      const footBottom = 18;
      const points = [
        { x: worldX - halfW, y: worldY + footTop },
        { x: worldX + halfW, y: worldY + footTop },
        { x: worldX - halfW, y: worldY + footBottom },
        { x: worldX + halfW, y: worldY + footBottom }
      ];

      for (const pt of points) {
        const c = Math.floor(pt.x / TILE_SIZE);
        const r = Math.floor(pt.y / TILE_SIZE);
        if (isSolidTile(c, r)) return false;
      }
      return true;
    }

    // ========================================================================
    // MAIN 60FPS GAME & RENDER LOOP
    // ========================================================================
    update(time, delta) {
      const dt = delta / 1000;

      // 1. Local Player Movement & Keyboard Actions
      const selfEntity = clientState.selfId
        ? this.playerEntities.get(clientState.selfId)
        : null;

      if (selfEntity && clientState.joined && !isTypingInInput()) {
        let vx = 0;
        let vy = 0;

        if (this.cursors.left.isDown || this.wasd.left.isDown) vx -= 1;
        if (this.cursors.right.isDown || this.wasd.right.isDown) vx += 1;
        if (this.cursors.up.isDown || this.wasd.up.isDown) vy -= 1;
        if (this.cursors.down.isDown || this.wasd.down.isDown) vy += 1;

        if (vx !== 0 && vy !== 0) {
          const inv = 1 / Math.SQRT2;
          vx *= inv;
          vy *= inv;
        }

        const moving = vx !== 0 || vy !== 0;
        if (moving) {
          if (Math.abs(vx) > Math.abs(vy)) {
            selfEntity.dir = vx > 0 ? 'right' : 'left';
          } else {
            selfEntity.dir = vy > 0 ? 'down' : 'up';
          }

          const nextX = selfEntity.container.x + vx * MOVE_SPEED * dt;
          const nextY = selfEntity.container.y + vy * MOVE_SPEED * dt;

          if (this.canMoveTo(nextX, selfEntity.container.y)) {
            selfEntity.container.x = nextX;
          }
          if (this.canMoveTo(selfEntity.container.x, nextY)) {
            selfEntity.container.y = nextY;
          }
          // When walking with keyboard, snap target reticle to facing tile
          this.pointerTile.active = false;
        }

        selfEntity.moving = moving;
        selfEntity.targetX = selfEntity.container.x;
        selfEntity.targetY = selfEntity.container.y;

        // Space or E uses active tool on facing tile (or ships crops if facing bin)
        if (
          Phaser.Input.Keyboard.JustDown(this.wasd.space) ||
          Phaser.Input.Keyboard.JustDown(this.wasd.actionE)
        ) {
          const facing = this.getFacingTile(selfEntity);
          this.performFarmActionAt(facing.col, facing.row);
        }

        // Highlight "Ship Crops" button when standing near Shipping Bin with crops
        const pCol = Math.floor(selfEntity.container.x / TILE_SIZE);
        const pRow = Math.floor(selfEntity.container.y / TILE_SIZE);
        const sellBtn = document.getElementById('sell-bin-btn');
        if (sellBtn) {
          sellBtn.classList.toggle(
            'ready',
            isNearShippingBin(pCol, pRow) && clientState.cropsCarried > 0
          );
        }

        // Network-efficient throttled movement broadcast (20 Hz max, delta-checked)
        if (time - this.lastMoveEmitTime >= NETWORK_SEND_INTERVAL_MS) {
          const movedEnough =
            Math.abs(selfEntity.container.x - this.lastSentState.x) > 0.5 ||
            Math.abs(selfEntity.container.y - this.lastSentState.y) > 0.5 ||
            selfEntity.dir !== this.lastSentState.dir ||
            selfEntity.moving !== this.lastSentState.moving ||
            clientState.activeTool !== this.lastSentState.tool;

          if (movedEnough) {
            this.lastMoveEmitTime = time;
            this.lastSentState = {
              x: Math.round(selfEntity.container.x * 10) / 10,
              y: Math.round(selfEntity.container.y * 10) / 10,
              dir: selfEntity.dir,
              moving: selfEntity.moving,
              tool: clientState.activeTool
            };
            socket.emit('playerMove', {
              ...this.lastSentState,
              seedType: clientState.activeSeed
            });
          }
        }
      }

      // 2. Smooth Remote Player Interpolation & Walk Cycle Animation
      for (const [id, entity] of this.playerEntities.entries()) {
        if (id !== clientState.selfId) {
          const lerpFactor = Math.min(1, dt * 14);
          const dx = entity.targetX - entity.container.x;
          const dy = entity.targetY - entity.container.y;
          entity.container.x += dx * lerpFactor;
          entity.container.y += dy * lerpFactor;
          entity.moving = Math.hypot(dx, dy) > 1.2 || entity.moving;
        }

        entity.container.setDepth(entity.container.y);

        // Animate 3-frame pixel walk cycle
        let walkFrame = 0;
        if (entity.moving) {
          entity.walkClock += delta;
          const step = Math.floor(entity.walkClock / 140) % 4;
          walkFrame = step === 1 ? 1 : step === 3 ? 2 : 0;
        } else {
          entity.walkClock = 0;
        }

        const frameKey = `farmer_${entity.color}_${entity.avatar}_${entity.dir}_${walkFrame}`;
        if (this.textures.exists(frameKey)) {
          entity.sprite.setTexture(frameKey);
        }
      }

      // 3. Draw Target Tile Reticle
      this.updateTileReticle(selfEntity);

      // 4. Update Continuous Day/Night WebGL Shader, Lanterns & Fireflies
      this.updateDayNightAtmosphere(time);
    }

    updateTileReticle(selfEntity) {
      this.reticle.clear();
      if (!selfEntity || !clientState.joined) return;

      const target = this.pointerTile.active
        ? { col: this.pointerTile.col, row: this.pointerTile.row }
        : this.getFacingTile(selfEntity);

      if (
        target.col <= 0 ||
        target.col >= MAP_COLS - 1 ||
        target.row <= 0 ||
        target.row >= MAP_ROWS - 1
      ) {
        return;
      }

      const tx = target.col * TILE_SIZE;
      const ty = target.row * TILE_SIZE;
      const distTiles =
        Math.hypot(
          tx + TILE_SIZE / 2 - selfEntity.container.x,
          ty + TILE_SIZE / 2 - selfEntity.container.y
        ) / TILE_SIZE;

      let strokeColor = 0xfef08a; // Default golden highlight
      if (distTiles > 3.5) {
        strokeColor = 0xef4444; // Out of reach
      } else if (isPondTile(target.col, target.row)) {
        strokeColor = 0x38bdf8; // Refill water
      } else if (isShippingBinTile(target.col, target.row)) {
        strokeColor = 0x4ade80; // Sell crops
      }

      this.reticle.lineStyle(2, strokeColor, 0.85);
      this.reticle.strokeRect(tx + 2, ty + 2, TILE_SIZE - 4, TILE_SIZE - 4);
    }

    updateDayNightAtmosphere(time) {
      // Smoothly extrapolate timeOfDay between 3-second server clock syncs
      const elapsedSinceSync = performance.now() - clientState.lastTimeSyncAt;
      const t = (clientState.worldTime.timeOfDay + elapsedSinceSync / 180000) % 1;

      // Compute smooth ambient RGB + nightFactor from timeOfDay (0=midnight, 0.25=6am, 0.5=noon, 0.78=dusk)
      let r = 1.0;
      let g = 1.0;
      let b = 1.0;
      let nightFactor = 0.0;

      if (t >= 0.25 && t < 0.68) {
        // Bright sunny daytime
        r = 1.0;
        g = 1.0;
        b = 0.98;
        nightFactor = 0.0;
      } else if (t >= 0.68 && t < 0.82) {
        // Golden Stardew Sunset transition
        const p = (t - 0.68) / 0.14;
        r = Phaser.Math.Linear(1.0, 0.92, p);
        g = Phaser.Math.Linear(1.0, 0.72, p);
        b = Phaser.Math.Linear(0.98, 0.68, p);
        nightFactor = p * 0.45;
      } else if (t >= 0.82 || t < 0.16) {
        // Cozy Starry Night
        const nightProgress =
          t >= 0.82 ? Math.min(1, (t - 0.82) / 0.08) : 1.0;
        r = Phaser.Math.Linear(0.92, 0.52, nightProgress);
        g = Phaser.Math.Linear(0.72, 0.58, nightProgress);
        b = Phaser.Math.Linear(0.68, 0.86, nightProgress);
        nightFactor = Phaser.Math.Linear(0.45, 0.88, nightProgress);
      } else {
        // Rosy Dawn (0.16 -> 0.25)
        const p = (t - 0.16) / 0.09;
        r = Phaser.Math.Linear(0.52, 1.0, p);
        g = Phaser.Math.Linear(0.58, 1.0, p);
        b = Phaser.Math.Linear(0.86, 0.98, p);
        nightFactor = Phaser.Math.Linear(0.88, 0.0, p);
      }

      if (this.dayNightShader) {
        this.dayNightShader.ambientTint = [r, g, b];
        this.dayNightShader.nightFactor = nightFactor;
      }

      // Glow farm lanterns & player warm aura at dusk/night
      const lanternAlpha = 0.08 + nightFactor * 0.78;
      const flicker = Math.sin(time * 0.006) * 0.04;
      for (const glow of this.lanternGlows) {
        glow.setAlpha(Math.max(0.05, lanternAlpha + flicker));
      }

      for (const entity of this.playerEntities.values()) {
        entity.nightAura.setAlpha(nightFactor * 0.42);
      }

      // Drift fireflies softly across the meadow in evening/night
      for (const fly of this.fireflies) {
        fly.sprite.x = fly.baseX + Math.sin(time * 0.0012 + fly.seed) * 26;
        fly.sprite.y = fly.baseY + Math.cos(time * 0.0015 + fly.seed) * 18;
        const twinkle = 0.55 + 0.45 * Math.sin(time * 0.005 + fly.seed * 2);
        fly.sprite.setAlpha(nightFactor > 0.25 ? nightFactor * twinkle * 0.85 : 0);
      }

      updateClockHUD(clientState.worldTime.dayNumber, t);
    }
  }

  // ==========================================================================
  // DOM HUD, LOBBY PREVIEW & SOCKET EVENT WIRING
  // ==========================================================================
  function isTypingInInput() {
    const active = document.activeElement;
    return active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA');
  }

  function renderLobbyAvatarPreview() {
    const canvas = document.getElementById('avatar-preview');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Offscreen 16x20 buffer scaled crisp 3x into preview box
    const off = document.createElement('canvas');
    off.width = 16;
    off.height = 20;
    const offCtx = off.getContext('2d');
    drawFarmerPixelArt(
      offCtx,
      clientState.selectedColor,
      clientState.selectedAvatar,
      'down',
      0
    );
    ctx.drawImage(off, 8, 4, 48, 58);
  }

  function renderHotbarIcons() {
    document.querySelectorAll('.tool-icon-canvas').forEach((canvas) => {
      const tool = canvas.dataset.icon;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, 32, 32);

      const off = document.createElement('canvas');
      off.width = 16;
      off.height = 16;
      drawToolIconPixelArt(off.getContext('2d'), tool, clientState.activeSeed);
      ctx.drawImage(off, 0, 0, 32, 32);
    });
  }

  function selectTool(toolName) {
    if (!['hoe', 'seed', 'water', 'harvest'].includes(toolName)) return;
    clientState.activeTool = toolName;
    document.querySelectorAll('.tool-slot').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tool === toolName);
    });
  }

  function selectSeed(seedType) {
    if (!SEED_LABELS[seedType]) return;
    clientState.activeSeed = seedType;
    document.querySelectorAll('.seed-chip').forEach((chip) => {
      chip.classList.toggle('active', chip.dataset.seed === seedType);
    });
    const labelEl = document.getElementById('seed-slot-label');
    if (labelEl) labelEl.textContent = SEED_LABELS[seedType];
    renderHotbarIcons();
    selectTool('seed');
  }

  function updateEconomyHUD(econ, animateBump = true) {
    const prevGold = clientState.economy.sharedGold;
    clientState.economy = { ...clientState.economy, ...econ };

    const goldEl = document.getElementById('hud-gold');
    const shippedEl = document.getElementById('hud-shipped-count');
    const goldBox = document.getElementById('gold-box');

    if (goldEl) goldEl.textContent = clientState.economy.sharedGold;
    if (shippedEl) shippedEl.textContent = clientState.economy.cropsShipped;

    if (animateBump && clientState.economy.sharedGold > prevGold && goldBox) {
      goldBox.classList.remove('bump');
      void goldBox.offsetWidth;
      goldBox.classList.add('bump');
      setTimeout(() => goldBox.classList.remove('bump'), 260);
    }
  }

  function updateInventoryHUD(sync) {
    if (typeof sync.cropsCarried === 'number') {
      clientState.cropsCarried = sync.cropsCarried;
    }
    if (sync.basket) {
      clientState.basket = sync.basket;
    }
    if (typeof sync.waterCharges === 'number') {
      clientState.waterCharges = sync.waterCharges;
    }

    const basketEl = document.getElementById('hud-basket-count');
    if (basketEl) basketEl.textContent = clientState.cropsCarried;

    const waterFill = document.getElementById('water-meter-fill');
    if (waterFill) {
      const pct = Math.round(
        (clientState.waterCharges / clientState.maxWaterCharges) * 100
      );
      waterFill.style.width = `${pct}%`;
    }
  }

  function updateClockHUD(dayNum, timeOfDay) {
    const totalMinutes = Math.floor(timeOfDay * 24 * 60);
    const hours24 = Math.floor(totalMinutes / 60) % 24;
    const mins = Math.floor((totalMinutes % 60) / 10) * 10;
    const suffix = hours24 >= 12 ? 'PM' : 'AM';
    const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
    const timeStr = `${String(hours12).padStart(2, '0')}:${String(mins).padStart(2, '0')} ${suffix}`;

    const clockEl = document.getElementById('hud-day-time');
    if (clockEl) clockEl.textContent = `Day ${dayNum} • ${timeStr}`;

    const iconEl = document.getElementById('hud-phase-icon');
    if (iconEl) {
      if (timeOfDay >= 0.23 && timeOfDay < 0.7) iconEl.textContent = '☀️';
      else if (timeOfDay >= 0.7 && timeOfDay < 0.82) iconEl.textContent = '🌅';
      else iconEl.textContent = '🌙';
    }
  }

  function appendChatLine({ author, color, text, system = false }) {
    const box = document.getElementById('chat-messages');
    if (!box) return;

    const line = document.createElement('div');
    line.className = system ? 'chat-line system' : 'chat-line';

    if (system) {
      line.textContent = `• ${text}`;
    } else {
      const nameSpan = document.createElement('span');
      nameSpan.className = 'chat-author';
      nameSpan.style.color = color || '#7c471e';
      nameSpan.textContent = `${author}: `;
      line.appendChild(nameSpan);
      line.appendChild(document.createTextNode(text));
    }

    box.appendChild(line);
    while (box.children.length > 40) {
      box.removeChild(box.firstChild);
    }
    box.scrollTop = box.scrollHeight;
  }

  // ==========================================================================
  // SOCKET.IO EVENT LISTENERS
  // ==========================================================================
  socket.on('lobbyStats', ({ connectedSockets, activeFarmers }) => {
    const lobbyCount = document.getElementById('lobby-player-count');
    if (lobbyCount) {
      lobbyCount.textContent = `${activeFarmers} Farmer${
        activeFarmers === 1 ? '' : 's'
      } Active • ${connectedSockets} Connected`;
    }
    const hudCount = document.getElementById('hud-online-count');
    if (hudCount) {
      hudCount.textContent = `${activeFarmers} Farmer${
        activeFarmers === 1 ? '' : 's'
      } Online`;
    }
  });

  socket.on('worldSnapshot', (snapshot) => {
    clientState.initialSnapshot = snapshot;
    if (activeScene) {
      activeScene.applyWorldSnapshot(snapshot);
    }
  });

  socket.on('joinedSuccess', (payload) => {
    clientState.joined = true;
    clientState.selfId = payload.selfId;

    document.getElementById('lobby-overlay').classList.add('hidden');
    document.getElementById('hud-layer').classList.remove('hidden');

    updateInventoryHUD(payload.player);
    if (activeScene) {
      activeScene.applyWorldSnapshot(payload);
    }
  });

  socket.on('playerJoined', (newPlayer) => {
    if (activeScene) {
      activeScene.upsertPlayerEntity(newPlayer);
    }
  });

  socket.on('playerMoved', (moveData) => {
    if (!activeScene) return;
    const entity = activeScene.playerEntities.get(moveData.id);
    if (entity) {
      entity.targetX = moveData.x;
      entity.targetY = moveData.y;
      entity.dir = moveData.dir;
      entity.moving = moveData.moving;
      entity.tool = moveData.tool;
    }
  });

  socket.on('playerActionAnim', ({ id }) => {
    if (activeScene) {
      activeScene.playToolSwingAnim(id);
    }
  });

  socket.on('playerLeft', ({ id }) => {
    if (activeScene) {
      activeScene.removePlayerEntity(id);
    }
  });

  socket.on('tileUpdated', (payload) => {
    if (activeScene && payload.tile) {
      activeScene.upsertFarmTile(payload.key, payload.tile, payload.effect, payload);
    }
  });

  socket.on('toolEffect', ({ effect, col, row }) => {
    if (!activeScene) return;
    const cx = col * TILE_SIZE + TILE_SIZE / 2;
    const cy = row * TILE_SIZE + TILE_SIZE / 2;
    if (effect === 'refill') {
      activeScene.waterEmitter.explode(18, cx, cy);
      activeScene.spawnFloatingText(cx, cy - 12, 'Can Refilled!', '#38bdf8');
    }
  });

  socket.on('playerInventorySync', (sync) => {
    updateInventoryHUD(sync);
  });

  socket.on('economyUpdated', (econ) => {
    updateEconomyHUD(econ, true);
  });

  socket.on('cropsShipped', (data) => {
    updateEconomyHUD(data.economy, true);
    appendChatLine({
      system: true,
      text: `${data.playerName} shipped ${data.summary} for +${data.earnedGold}G!`
    });

    if (activeScene) {
      const binX = 19 * TILE_SIZE;
      const binY = 3.5 * TILE_SIZE;
      activeScene.sparkleEmitter.explode(26, binX, binY - 8);
      activeScene.spawnFloatingText(binX, binY - 24, `+${data.earnedGold}G!`, '#fde047');
      if (activeScene.shippingBinSprite) {
        activeScene.tweens.add({
          targets: activeScene.shippingBinSprite,
          scaleY: PIXEL_SCALE * 1.18,
          scaleX: PIXEL_SCALE * 0.92,
          yoyo: true,
          duration: 130
        });
      }
    }
  });

  socket.on('actionFeedback', ({ col, row, message }) => {
    if (activeScene) {
      const cx = col * TILE_SIZE + TILE_SIZE / 2;
      const cy = row * TILE_SIZE + TILE_SIZE / 2;
      activeScene.spawnFloatingText(cx, cy - 16, message, '#fed7aa');
    }
  });

  socket.on('playerEmote', ({ id, emote }) => {
    if (activeScene) {
      activeScene.showPlayerBubble(id, EMOTE_ICONS[emote] || '👋', 2400);
    }
  });

  socket.on('chatMessage', ({ id, name, color, text }) => {
    appendChatLine({ author: name, color, text });
    if (activeScene) {
      activeScene.showPlayerBubble(id, text, 3600);
    }
  });

  socket.on('systemMessage', ({ text }) => {
    appendChatLine({ system: true, text });
  });

  socket.on('worldTimeSync', (worldTime) => {
    clientState.worldTime = worldTime;
    clientState.lastTimeSyncAt = performance.now();
  });

  // ==========================================================================
  // UI CONTROLS INITIALIZATION & BOOTSTRAP
  // ==========================================================================
  function initDOMControls() {
    // Randomize default cozy farmer name placeholder suggestion
    const nameInput = document.getElementById('player-name');
    const cozyNames = ['Robin', 'Abigail', 'Shane', 'Leah', 'Manuel', 'Penny', 'Shirley', 'Hazel'];
    if (nameInput && !nameInput.value) {
      const pick = cozyNames[Math.floor(Math.random() * cozyNames.length)];
      nameInput.value = pick.charAt(0).toUpperCase() + pick.slice(1);
    }

    renderLobbyAvatarPreview();
    renderHotbarIcons();

    // Outfit Color Picker
    document.querySelectorAll('.color-swatch').forEach((btn) => {
      btn.addEventListener('click', () => {
        document
          .querySelectorAll('.color-swatch')
          .forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        clientState.selectedColor = btn.dataset.color;
        renderLobbyAvatarPreview();
      });
    });

    // Hat / Avatar Picker
    document.querySelectorAll('.avatar-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document
          .querySelectorAll('.avatar-btn')
          .forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        clientState.selectedAvatar = btn.dataset.avatar;
        renderLobbyAvatarPreview();
      });
    });

    // Lobby Form Submit
    document.getElementById('join-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = nameInput.value.trim() || 'Farmer';
      socket.emit('joinGame', {
        name,
        color: clientState.selectedColor,
        avatar: clientState.selectedAvatar
      });
    });

    // Hotbar Tool Slots
    document.querySelectorAll('.tool-slot').forEach((btn) => {
      btn.addEventListener('click', () => selectTool(btn.dataset.tool));
    });

    // Seed Variety Chips
    document.querySelectorAll('.seed-chip').forEach((chip) => {
      chip.addEventListener('click', () => selectSeed(chip.dataset.seed));
    });

    // Emote Buttons
    document.querySelectorAll('.emote-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        socket.emit('playerEmote', { emote: btn.dataset.emote });
      });
    });

    // Ship Crops button
    document.getElementById('sell-bin-btn').addEventListener('click', () => {
      socket.emit('sellAtBin');
    });

    // Multiplayer Chat Form
    const chatInput = document.getElementById('chat-input');
    document.getElementById('chat-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const text = chatInput.value.trim();
      if (text) {
        socket.emit('chatMessage', { text });
        chatInput.value = '';
      }
      chatInput.blur();
    });

    // Global Keyboard Shortcuts (1-4 Tools, Q Cycle Seed, 5-8 Emotes, Enter Chat)
    window.addEventListener('keydown', (e) => {
      if (!clientState.joined) return;

      if (e.key === 'Enter' && document.activeElement !== chatInput) {
        chatInput.focus();
        e.preventDefault();
        return;
      }

      if (e.key === 'Escape' && document.activeElement === chatInput) {
        chatInput.blur();
        return;
      }

      if (isTypingInInput()) return;

      if (e.key === '1') selectTool('hoe');
      else if (e.key === '2') selectTool('seed');
      else if (e.key === '3') selectTool('water');
      else if (e.key === '4') selectTool('harvest');
      else if (e.key === 'q' || e.key === 'Q') {
        const nextIdx =
          (SEED_ORDER.indexOf(clientState.activeSeed) + 1) % SEED_ORDER.length;
        selectSeed(SEED_ORDER[nextIdx]);
      } else if (e.key === '5') socket.emit('playerEmote', { emote: 'wave' });
      else if (e.key === '6') socket.emit('playerEmote', { emote: 'heart' });
      else if (e.key === '7') socket.emit('playerEmote', { emote: 'exclaim' });
      else if (e.key === '8') socket.emit('playerEmote', { emote: 'star' });
    });
  }

  // Launch Phaser 3 with STRICT WebGL configuration (no Canvas fallback!)
  window.addEventListener('DOMContentLoaded', () => {
    initDOMControls();

    const phaserConfig = {
      type: Phaser.WEBGL, // Strict Lab 4 Requirement: WebGL/WebGL2 only
      parent: 'game-container',
      width: window.innerWidth,
      height: window.innerHeight,
      pixelArt: true,
      antialias: false,
      roundPixels: true,
      backgroundColor: '#1e3522',
      scale: {
        mode: Phaser.Scale.RESIZE,
        autoCenter: Phaser.Scale.CENTER_BOTH
      },
      scene: [FarmScene]
    };

    new Phaser.Game(phaserConfig);
  });
})();
