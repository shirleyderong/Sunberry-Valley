/**
 * server.js
 * Authoritative Node.js + Express + Socket.io Multiplayer Server
 * Lab 4: In-Browser Graphics (WebGL) & Multiplayer Farming Loop
 */

const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

// Serve static frontend files
app.use(express.static(path.join(__dirname, 'public')));

// ============================================================================
// SHARED WORLD CONFIGURATION & CONSTANTS
// ============================================================================
const TILE_SIZE = 48;
const MAP_COLS = 28;
const MAP_ROWS = 20;

// Growth stage timing: 11 seconds per stage (3 transitions: 0 -> 1 -> 2 -> 3 = ~33s total)
// Fast enough to showcase full planting-to-harvest loop live in a short lab demo!
const STAGE_DURATION_MS = 11000;
const MAX_CROP_STAGE = 3;

// Day/Night cycle: 180 seconds per full in-game day
const DAY_DURATION_MS = 180000;

const CROP_CATALOG = {
  parsnip: {
    name: 'Parsnip',
    harvestBonus: 5,
    shipValue: 25
  },
  strawberry: {
    name: 'Strawberry',
    harvestBonus: 8,
    shipValue: 40
  },
  starfruit: {
    name: 'Starfruit',
    harvestBonus: 12,
    shipValue: 60
  }
};

const ALLOWED_COLORS = [
  '#e05a47', // Berry Red
  '#3b82f6', // Cobalt Blue
  '#22c55e', // Meadow Green
  '#a855f7', // Plum Purple
  '#f59e0b', // Honey Gold
  '#ec4899'  // Blossom Pink
];

const ALLOWED_AVATARS = ['strawhat', 'bandana', 'overalls', 'sunhat'];

// Helper functions matching deterministic map geometry shared with client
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
  // Path from cabin porch down to farm plot, west to pond, east to shipping bin
  if (col === 13 && row >= 4 && row <= 6) return true;
  if (row === 5 && col >= 7 && col <= 19) return true;
  if (col === 7 && row >= 5 && row <= 13) return true;
  if ((col === 18 || col === 19) && row === 4) return true;
  return false;
}

function isBorderObstacle(col, row) {
  return col === 0 || row === 0 || col === MAP_COLS - 1 || row === MAP_ROWS - 1;
}

function isFarmableTile(col, row) {
  if (col < 2 || col >= MAP_COLS - 2 || row < 2 || row >= MAP_ROWS - 2) return false;
  if (isPondTile(col, row)) return false;
  if (isCabinObstacle(col, row)) return false;
  if (isShippingBinTile(col, row)) return false;
  if (isPathTile(col, row)) return false;
  // Scenic trees / fences corners
  if ((col <= 3 && row <= 3) || (col >= MAP_COLS - 4 && row <= 3)) return false;
  if ((col <= 2 && row >= MAP_ROWS - 3) || (col >= MAP_COLS - 4 && row >= MAP_ROWS - 4)) return false;
  // Primary fertile plot + surrounding meadow grass can be tilled except cabin front yard
  if (row <= 4 && col >= 10 && col <= 20) return false;
  return true;
}

function isNearPond(col, row) {
  for (let r = 11; r <= 15; r++) {
    for (let c = 3; c <= 6; c++) {
      if (Math.abs(col - c) <= 1 && Math.abs(row - r) <= 1) return true;
    }
  }
  return false;
}

function isNearShippingBin(col, row) {
  return col >= 17 && col <= 20 && row >= 2 && row <= 5;
}

// ============================================================================
// AUTHORITATIVE SERVER STATE
// ============================================================================
const players = new Map();     // socket.id -> Player object
const farmTiles = new Map();   // "col,row" -> TileState

const economy = {
  sharedGold: 100,
  cropsHarvested: 0,
  cropsShipped: 0
};

let serverStartTime = Date.now();
let dayNumber = 1;

// Seed a small starter patch on server boot so newcomers immediately see farm life
function seedStarterFarm() {
  const starterPlots = [
    { col: 11, row: 8, watered: true, crop: { type: 'parsnip', stage: 2, progressMs: 4000 } },
    { col: 12, row: 8, watered: true, crop: { type: 'parsnip', stage: 3, progressMs: 0 } },
    { col: 13, row: 8, watered: true, crop: { type: 'strawberry', stage: 1, progressMs: 2000 } },
    { col: 11, row: 9, watered: false, crop: null },
    { col: 12, row: 9, watered: true, crop: { type: 'starfruit', stage: 0, progressMs: 0 } }
  ];

  for (const item of starterPlots) {
    farmTiles.set(`${item.col},${item.row}`, {
      col: item.col,
      row: item.row,
      tilled: true,
      watered: item.watered,
      crop: item.crop
    });
  }
}

seedStarterFarm();

function getWorldTimeSnapshot() {
  const elapsed = Date.now() - serverStartTime;
  // Start morning at 0.26 (approx 6:15 AM) so newly started servers begin in bright cozy daylight
  const rawProgress = (elapsed / DAY_DURATION_MS) + 0.26;
  dayNumber = Math.floor(rawProgress) + 1;
  const timeOfDay = rawProgress % 1; // 0.0 (midnight) .. 0.5 (noon) .. 1.0 (midnight)
  return {
    dayNumber,
    timeOfDay
  };
}

function serializeFarmTiles() {
  const obj = {};
  for (const [key, tile] of farmTiles.entries()) {
    obj[key] = tile;
  }
  return obj;
}

function serializePlayers() {
  const obj = {};
  for (const [id, p] of players.entries()) {
    obj[id] = p;
  }
  return obj;
}

function broadcastLobbyStats() {
  io.emit('lobbyStats', {
    connectedSockets: io.engine.clientsCount,
    activeFarmers: players.size
  });
}

function sanitizeName(rawName) {
  if (typeof rawName !== 'string') return 'Farmer';
  const cleaned = rawName.trim().replace(/[<>]/g, '').slice(0, 16);
  return cleaned.length > 0 ? cleaned : 'Farmer';
}

function getInventoryTotal(basket) {
  return Object.values(basket).reduce((sum, count) => sum + (count || 0), 0);
}

// ============================================================================
// SOCKET.IO MULTIPLAYER HANDLERS
// ============================================================================
io.on('connection', (socket) => {
  // Immediately send world preview & live lobby count even before joining
  socket.emit('worldSnapshot', {
    players: serializePlayers(),
    farmTiles: serializeFarmTiles(),
    economy,
    worldTime: getWorldTimeSnapshot(),
    config: {
      tileSize: TILE_SIZE,
      mapCols: MAP_COLS,
      mapRows: MAP_ROWS,
      stageDurationMs: STAGE_DURATION_MS
    }
  });

  broadcastLobbyStats();

  // Player submits Lobby Join Form
  socket.on('joinGame', (payload = {}) => {
    const name = sanitizeName(payload.name);
    const color = ALLOWED_COLORS.includes(payload.color) ? payload.color : ALLOWED_COLORS[0];
    const avatar = ALLOWED_AVATARS.includes(payload.avatar) ? payload.avatar : ALLOWED_AVATARS[0];

    // Spawn near cabin porch with slight offset so simultaneous joiners don't stack identically
    const spawnOffsetIndex = players.size % 5;
    const spawnCol = 12 + (spawnOffsetIndex % 3);
    const spawnRow = 5 + Math.floor(spawnOffsetIndex / 3);

    const newPlayer = {
      id: socket.id,
      name,
      color,
      avatar,
      x: spawnCol * TILE_SIZE + TILE_SIZE / 2,
      y: spawnRow * TILE_SIZE + TILE_SIZE / 2,
      dir: 'down',
      moving: false,
      tool: 'hoe',
      seedType: 'parsnip',
      waterCharges: 12,
      maxWaterCharges: 12,
      basket: { parsnip: 0, strawberry: 0, starfruit: 0 },
      cropsCarried: 0
    };

    players.set(socket.id, newPlayer);

    // Send full authoritative state to the newly joined player (handles late joiners)
    socket.emit('joinedSuccess', {
      selfId: socket.id,
      player: newPlayer,
      players: serializePlayers(),
      farmTiles: serializeFarmTiles(),
      economy,
      worldTime: getWorldTimeSnapshot()
    });

    // Notify everyone else
    socket.broadcast.emit('playerJoined', newPlayer);
    io.emit('systemMessage', {
      text: `${name} arrived at Sunberry Farm!`,
      timestamp: Date.now()
    });
    broadcastLobbyStats();
  });

  // Real-time player movement & active tool sync
  socket.on('playerMove', (data = {}) => {
    const player = players.get(socket.id);
    if (!player) return;

    const maxX = (MAP_COLS - 1) * TILE_SIZE;
    const maxY = (MAP_ROWS - 1) * TILE_SIZE;

    if (typeof data.x === 'number' && Number.isFinite(data.x)) {
      player.x = Math.max(TILE_SIZE, Math.min(maxX, data.x));
    }
    if (typeof data.y === 'number' && Number.isFinite(data.y)) {
      player.y = Math.max(TILE_SIZE, Math.min(maxY, data.y));
    }
    if (['up', 'down', 'left', 'right'].includes(data.dir)) {
      player.dir = data.dir;
    }
    player.moving = Boolean(data.moving);

    if (['hoe', 'seed', 'water', 'harvest'].includes(data.tool)) {
      player.tool = data.tool;
    }
    if (CROP_CATALOG[data.seedType]) {
      player.seedType = data.seedType;
    }

    socket.broadcast.emit('playerMoved', {
      id: socket.id,
      x: player.x,
      y: player.y,
      dir: player.dir,
      moving: player.moving,
      tool: player.tool,
      seedType: player.seedType
    });
  });

  // Farming & World Interaction (Server-Authoritative)
  socket.on('farmAction', (data = {}) => {
    const player = players.get(socket.id);
    if (!player) return;

    const col = Math.floor(Number(data.col));
    const row = Math.floor(Number(data.row));
    const tool = typeof data.tool === 'string' ? data.tool : player.tool;
    const seedType = CROP_CATALOG[data.seedType] ? data.seedType : player.seedType;

    if (
      !Number.isInteger(col) ||
      !Number.isInteger(row) ||
      col < 0 ||
      col >= MAP_COLS ||
      row < 0 ||
      row >= MAP_ROWS ||
      isBorderObstacle(col, row)
    ) {
      return;
    }

    // Validate player reach (generous ~3.2 tiles to account for network latency)
    const targetCenterX = col * TILE_SIZE + TILE_SIZE / 2;
    const targetCenterY = row * TILE_SIZE + TILE_SIZE / 2;
    const distTiles = Math.hypot(targetCenterX - player.x, targetCenterY - player.y) / TILE_SIZE;
    if (distTiles > 3.5) {
      socket.emit('actionFeedback', {
        type: 'warn',
        col,
        row,
        message: 'Move closer!'
      });
      return;
    }

    player.tool = ['hoe', 'seed', 'water', 'harvest'].includes(tool) ? tool : player.tool;
    player.seedType = seedType;

    // 1. Check Shipping Bin interaction (works regardless of selected tool if clicking bin)
    if (isShippingBinTile(col, row) || (data.interactBin && isNearShippingBin(col, row))) {
      const totalCrops = getInventoryTotal(player.basket);
      if (totalCrops <= 0) {
        socket.emit('actionFeedback', {
          type: 'info',
          col: 18,
          row: 3,
          message: 'Basket empty! Harvest crops first.'
        });
        return;
      }

      let earnedGold = 0;
      const breakdown = [];
      for (const [cropKey, qty] of Object.entries(player.basket)) {
        if (qty > 0 && CROP_CATALOG[cropKey]) {
          earnedGold += qty * CROP_CATALOG[cropKey].shipValue;
          breakdown.push(`${qty}x ${CROP_CATALOG[cropKey].name}`);
          player.basket[cropKey] = 0;
        }
      }
      player.cropsCarried = 0;

      economy.sharedGold += earnedGold;
      economy.cropsShipped += totalCrops;

      io.emit('cropsShipped', {
        playerId: player.id,
        playerName: player.name,
        earnedGold,
        shippedCount: totalCrops,
        summary: breakdown.join(', '),
        economy
      });

      socket.emit('playerInventorySync', {
        basket: player.basket,
        cropsCarried: player.cropsCarried,
        waterCharges: player.waterCharges
      });
      return;
    }

    // 2. Check Water Pond interaction (refills Watering Can)
    const playerCol = Math.floor(player.x / TILE_SIZE);
    const playerRow = Math.floor(player.y / TILE_SIZE);
    if (isPondTile(col, row) || (tool === 'water' && isPondTile(col, row))) {
      if (isNearPond(playerCol, playerRow) || distTiles <= 3.5) {
        player.waterCharges = player.maxWaterCharges;
        socket.emit('playerInventorySync', {
          basket: player.basket,
          cropsCarried: player.cropsCarried,
          waterCharges: player.waterCharges
        });
        io.emit('toolEffect', {
          playerId: player.id,
          effect: 'refill',
          col,
          row
        });
        return;
      }
    }

    // Broadcast player swing visual to peers
    socket.broadcast.emit('playerActionAnim', {
      id: player.id,
      tool,
      col,
      row
    });

    // 3. Tile Farming Mechanics
    const key = `${col},${row}`;
    const existing = farmTiles.get(key);

    if (tool === 'hoe') {
      if (!isFarmableTile(col, row)) {
        socket.emit('actionFeedback', {
          type: 'warn',
          col,
          row,
          message: 'Cannot till here'
        });
        return;
      }
      if (existing && existing.tilled) {
        return; // Already tilled
      }

      const newTile = {
        col,
        row,
        tilled: true,
        watered: false,
        crop: null
      };
      farmTiles.set(key, newTile);

      io.emit('tileUpdated', {
        key,
        tile: newTile,
        effect: 'till',
        actorId: player.id
      });
      return;
    }

    if (tool === 'seed') {
      if (!existing || !existing.tilled) {
        socket.emit('actionFeedback', {
          type: 'warn',
          col,
          row,
          message: 'Till soil with Hoe (1) first!'
        });
        return;
      }
      if (existing.crop) {
        socket.emit('actionFeedback', {
          type: 'info',
          col,
          row,
          message: 'Already planted!'
        });
        return;
      }

      existing.crop = {
        type: seedType,
        stage: 0,
        progressMs: 0
      };

      io.emit('tileUpdated', {
        key,
        tile: existing,
        effect: 'plant',
        actorId: player.id
      });
      return;
    }

    if (tool === 'water') {
      if (player.waterCharges <= 0) {
        socket.emit('actionFeedback', {
          type: 'warn',
          col,
          row,
          message: 'Watering can empty! Refill at the Pond.'
        });
        return;
      }
      if (!existing || !existing.tilled) {
        socket.emit('actionFeedback', {
          type: 'warn',
          col,
          row,
          message: 'Till soil before watering!'
        });
        return;
      }

      player.waterCharges = Math.max(0, player.waterCharges - 1);
      existing.watered = true;

      socket.emit('playerInventorySync', {
        basket: player.basket,
        cropsCarried: player.cropsCarried,
        waterCharges: player.waterCharges
      });

      io.emit('tileUpdated', {
        key,
        tile: existing,
        effect: 'water',
        actorId: player.id
      });
      return;
    }

    if (tool === 'harvest') {
      if (!existing || !existing.crop) {
        return;
      }
      if (existing.crop.stage < MAX_CROP_STAGE) {
        socket.emit('actionFeedback', {
          type: 'info',
          col,
          row,
          message: existing.watered
            ? `Growing (${existing.crop.stage + 1}/4)...`
            : 'Needs water to grow!'
        });
        return;
      }

      const harvestedType = existing.crop.type;
      const cropMeta = CROP_CATALOG[harvestedType] || CROP_CATALOG.parsnip;

      // Reset crop & moisture so soil stays tilled for next planting cycle
      existing.crop = null;
      existing.watered = false;

      player.basket[harvestedType] = (player.basket[harvestedType] || 0) + 1;
      player.cropsCarried = getInventoryTotal(player.basket);

      // Award instant harvest bonus + update shared economy; full value earned at Shipping Bin!
      economy.sharedGold += cropMeta.harvestBonus;
      economy.cropsHarvested += 1;

      socket.emit('playerInventorySync', {
        basket: player.basket,
        cropsCarried: player.cropsCarried,
        waterCharges: player.waterCharges
      });

      io.emit('tileUpdated', {
        key,
        tile: existing,
        effect: 'harvest',
        cropType: harvestedType,
        cropName: cropMeta.name,
        harvestBonus: cropMeta.harvestBonus,
        actorId: player.id,
        actorName: player.name
      });

      io.emit('economyUpdated', economy);
    }
  });

  // Quick Sell button / hotkey when standing near Shipping Bin
  socket.on('sellAtBin', () => {
    const player = players.get(socket.id);
    if (!player) return;

    const playerCol = Math.floor(player.x / TILE_SIZE);
    const playerRow = Math.floor(player.y / TILE_SIZE);
    if (!isNearShippingBin(playerCol, playerRow)) {
      socket.emit('actionFeedback', {
        type: 'warn',
        col: playerCol,
        row: playerRow,
        message: 'Walk over to the Shipping Bin to sell!'
      });
      return;
    }

    const totalCrops = getInventoryTotal(player.basket);
    if (totalCrops <= 0) {
      socket.emit('actionFeedback', {
        type: 'info',
        col: 18,
        row: 3,
        message: 'No harvested crops in basket!'
      });
      return;
    }

    let earnedGold = 0;
    const breakdown = [];
    for (const [cropKey, qty] of Object.entries(player.basket)) {
      if (qty > 0 && CROP_CATALOG[cropKey]) {
        earnedGold += qty * CROP_CATALOG[cropKey].shipValue;
        breakdown.push(`${qty}x ${CROP_CATALOG[cropKey].name}`);
        player.basket[cropKey] = 0;
      }
    }
    player.cropsCarried = 0;

    economy.sharedGold += earnedGold;
    economy.cropsShipped += totalCrops;

    io.emit('cropsShipped', {
      playerId: player.id,
      playerName: player.name,
      earnedGold,
      shippedCount: totalCrops,
      summary: breakdown.join(', '),
      economy
    });

    socket.emit('playerInventorySync', {
      basket: player.basket,
      cropsCarried: player.cropsCarried,
      waterCharges: player.waterCharges
    });
  });

  // Emotes (Wave, Heart, Exclaim, Star)
  socket.on('playerEmote', (data = {}) => {
    const player = players.get(socket.id);
    if (!player) return;

    const allowedEmotes = ['wave', 'heart', 'exclaim', 'star'];
    const emote = allowedEmotes.includes(data.emote) ? data.emote : 'wave';

    io.emit('playerEmote', {
      id: player.id,
      name: player.name,
      emote
    });
  });

  // In-game Chat Messages + Floating Speech Bubble
  socket.on('chatMessage', (data = {}) => {
    const player = players.get(socket.id);
    if (!player || typeof data.text !== 'string') return;

    const text = data.text.trim().replace(/[<>]/g, '').slice(0, 90);
    if (!text) return;

    io.emit('chatMessage', {
      id: player.id,
      name: player.name,
      color: player.color,
      text,
      timestamp: Date.now()
    });
  });

  // Clean Disconnection Handling
  socket.on('disconnect', () => {
    const departing = players.get(socket.id);
    if (departing) {
      players.delete(socket.id);
      io.emit('playerLeft', { id: socket.id, name: departing.name });
      io.emit('systemMessage', {
        text: `${departing.name} headed home for the day.`,
        timestamp: Date.now()
      });
    }
    broadcastLobbyStats();
  });
});

// ============================================================================
// SERVER CROP GROWTH & WORLD CLOCK TICK (1 Hz)
// ============================================================================
const TICK_INTERVAL_MS = 1000;
let tickCounter = 0;

setInterval(() => {
  tickCounter++;

  for (const [key, tile] of farmTiles.entries()) {
    if (tile.tilled && tile.watered && tile.crop && tile.crop.stage < MAX_CROP_STAGE) {
      tile.crop.progressMs = (tile.crop.progressMs || 0) + TICK_INTERVAL_MS;

      if (tile.crop.progressMs >= STAGE_DURATION_MS) {
        tile.crop.progressMs = 0;
        tile.crop.stage += 1;

        // Network-efficient delta broadcast: emit only when visual growth stage advances!
        io.emit('tileUpdated', {
          key,
          tile,
          effect: tile.crop.stage === MAX_CROP_STAGE ? 'ripe' : 'grow'
        });
      }
    }
  }

  // Sync authoritative day/night clock every 3 seconds to prevent drift across tabs
  if (tickCounter % 3 === 0) {
    io.emit('worldTimeSync', getWorldTimeSnapshot());
  }
}, TICK_INTERVAL_MS);

server.listen(PORT, () => {
  console.log('============================================================');
  console.log(`  Sunberry Valley Multiplayer Server (Lab 4 WebGL)`);
  console.log(`  Local URL:   http://localhost:${PORT}`);
  console.log('============================================================');
});
