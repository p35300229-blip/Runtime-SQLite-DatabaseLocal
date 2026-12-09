/* AEGIS-SWARM · simulation engine, runs in the page for the public build. */
(function () {
  "use strict";

  var TICK_MS = 2000;
  var MINUTES_PER_TICK = 5;
  var WORLD_W = 120;
  var WORLD_H = 80;

  var CELL_KM = 2;
  var GRID_W = 60;
  var GRID_H = 40;

  var ITEMS = ["Water", "Food Rations", "Medicine", "Blankets", "Fuel", "Shelter Kits"];
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  var GEO = {
    lat0: 10.96,
    lon0: 123.35,
    width: WORLD_W,
    height: WORLD_H,
    region: "Cebu Island",
    country: "Philippines"
  };

  var sim = null;

  /* ---------- helpers ---------- */

  function clamp(value, lo, hi) {
    return Math.min(Math.max(value, lo), hi);
  }

  function randInt(min, max) {
    return min + Math.floor(Math.random() * (max - min));
  }

  function round(value, digits) {
    var f = Math.pow(10, digits);
    return Math.round(value * f) / f;
  }

  function distance(ax, ay, bx, by) {
    var dx = ax - bx;
    var dy = ay - by;
    return Math.sqrt(dx * dx + dy * dy);
  }

  function fmt(value) {
    return String(round(value, 1));
  }

  function pad(value) {
    return value < 10 ? "0" + value : String(value);
  }

  function clockText(clock) {
    return pad(clock.getHours()) + ":" + pad(clock.getMinutes());
  }

  function dateText(clock) {
    return pad(clock.getDate()) + " " + MONTHS[clock.getMonth()] + " " + clock.getFullYear();
  }

  /* ---------- route planning ---------- */

  function MinHeap() {
    this.items = [];
  }

  MinHeap.prototype.push = function (node, cost) {
    var items = this.items;
    items.push({ node: node, cost: cost });
    var i = items.length - 1;
    while (i > 0) {
      var parent = (i - 1) >> 1;
      if (items[parent].cost <= items[i].cost) {
        break;
      }
      var swap = items[parent];
      items[parent] = items[i];
      items[i] = swap;
      i = parent;
    }
  };

  MinHeap.prototype.pop = function () {
    var items = this.items;
    if (!items.length) {
      return null;
    }

    var top = items[0];
    var last = items.pop();
    if (items.length) {
      items[0] = last;
      var i = 0;
      for (;;) {
        var left = i * 2 + 1;
        var right = left + 1;
        var smallest = i;
        if (left < items.length && items[left].cost < items[smallest].cost) {
          smallest = left;
        }
        if (right < items.length && items[right].cost < items[smallest].cost) {
          smallest = right;
        }
        if (smallest === i) {
          break;
        }
        var swap = items[i];
        items[i] = items[smallest];
        items[smallest] = swap;
        i = smallest;
      }
    }

    return top;
  };

  function cellX(x) {
    return Math.floor(clamp(x / CELL_KM, 0, GRID_W - 1));
  }

  function cellY(y) {
    return Math.floor(clamp(y / CELL_KM, 0, GRID_H - 1));
  }

  function planRoute(sx, sy, gx, gy, hazards) {
    var count = GRID_W * GRID_H;
    var cost = [];
    var i;

    for (i = 0; i < count; i++) {
      cost[i] = 1;
    }

    hazards.forEach(function (h) {
      var hx = cellX(h.x);
      var hy = cellY(h.y);
      var r = Math.ceil(h.radius / CELL_KM) + 1;

      for (var dy = -r; dy <= r; dy++) {
        for (var dx = -r; dx <= r; dx++) {
          var cx = hx + dx;
          var cy = hy + dy;
          if (cx < 0 || cy < 0 || cx >= GRID_W || cy >= GRID_H) {
            continue;
          }

          var wx = (cx + 0.5) * CELL_KM;
          var wy = (cy + 0.5) * CELL_KM;
          var d = distance(wx, wy, h.x, h.y);
          if (d > h.radius) {
            continue;
          }

          var idx = cy * GRID_W + cx;
          var t = 1 - d / Math.max(1, h.radius);
          if (h.severity >= 4 && t > 0.5) {
            cost[idx] = Infinity;
            continue;
          }

          var penalty = 1 + t * h.severity * 2.2;
          if (penalty > cost[idx]) {
            cost[idx] = penalty;
          }
        }
      }
    });

    var start = cellY(sy) * GRID_W + cellX(sx);
    var goal = cellY(gy) * GRID_W + cellX(gx);
    if (!isFinite(cost[start])) {
      cost[start] = 1;
    }
    if (!isFinite(cost[goal])) {
      cost[goal] = 1;
    }

    var dist = [];
    var prev = [];
    var done = [];
    for (i = 0; i < count; i++) {
      dist[i] = Infinity;
      prev[i] = -1;
      done[i] = false;
    }

    dist[start] = 0;
    var queue = new MinHeap();
    queue.push(start, 0);

    while (true) {
      var top = queue.pop();
      if (!top) {
        break;
      }

      var cur = top.node;
      if (done[cur]) {
        continue;
      }

      done[cur] = true;
      if (cur === goal) {
        break;
      }

      var cx2 = cur % GRID_W;
      var cy2 = Math.floor(cur / GRID_W);

      for (var oy = -1; oy <= 1; oy++) {
        for (var ox = -1; ox <= 1; ox++) {
          if (ox === 0 && oy === 0) {
            continue;
          }

          var nx = cx2 + ox;
          var ny = cy2 + oy;
          if (nx < 0 || ny < 0 || nx >= GRID_W || ny >= GRID_H) {
            continue;
          }

          var ni = ny * GRID_W + nx;
          if (!isFinite(cost[ni])) {
            continue;
          }

          var step = ox !== 0 && oy !== 0 ? 1.41421356 : 1;
          var nd = top.cost + step * cost[ni];
          if (nd < dist[ni]) {
            dist[ni] = nd;
            prev[ni] = cur;
            queue.push(ni, nd);
          }
        }
      }
    }

    if (!isFinite(dist[goal])) {
      return null;
    }

    var cells = [];
    for (var at = goal; at !== -1; at = prev[at]) {
      cells.push(at);
      if (at === start) {
        break;
      }
    }
    cells.reverse();

    var points = [];
    for (i = 0; i < cells.length; i++) {
      if (i % 2 === 0 || i === cells.length - 1) {
        var gx2 = cells[i] % GRID_W;
        var gy2 = Math.floor(cells[i] / GRID_W);
        points.push([round((gx2 + 0.5) * CELL_KM, 1), round((gy2 + 0.5) * CELL_KM, 1)]);
      }
    }

    points[0] = [round(sx, 1), round(sy, 1)];
    points[points.length - 1] = [round(gx, 1), round(gy, 1)];

    var total = 0;
    for (i = 1; i < points.length; i++) {
      total += distance(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1]);
    }

    var riskSum = 0;
    var crossed = [];
    points.forEach(function (p) {
      hazards.forEach(function (h) {
        var d = distance(p[0], p[1], h.x, h.y);
        if (d < h.radius) {
          riskSum += h.severity * (1 - d / Math.max(1, h.radius));
          if (crossed.indexOf(h.label) < 0) {
            crossed.push(h.label);
          }
        }
      });
    });

    return {
      points: points,
      distanceKm: round(total, 1),
      etaMinutes: 0,
      riskScore: Math.min(100, Math.round((riskSum / Math.max(1, points.length)) * 70)),
      crossesHazards: crossed
    };
  }

  /* ---------- state ---------- */

  function blankState() {
    return {
      tick: 0,
      nextOrderId: 0,
      nextEventId: 0,
      clock: new Date(),
      speed: 1,
      zones: [],
      suppliers: [],
      vehicles: [],
      hazards: [],
      orders: [],
      events: [],
      agents: {}
    };
  }

  function log(agentId, level, message, orderCode) {
    sim.nextEventId++;
    sim.events.unshift({
      id: sim.nextEventId,
      tick: sim.tick,
      clock: clockText(sim.clock),
      agent: agentId,
      level: level,
      message: message,
      orderCode: orderCode || null
    });

    if (sim.events.length > 160) {
      sim.events.length = 150;
    }
  }

  function act(agentId, message, level, orderCode) {
    var agent = sim.agents[agentId];
    if (!agent) {
      return;
    }

    agent.lastMessage = message;
    agent.lastActiveTick = sim.tick;
    log(agentId, level, message, orderCode);
  }

  function addStep(order, agent, message) {
    order.timeline.push({ clock: clockText(sim.clock), agent: agent, message: message });
    if (order.timeline.length > 20) {
      order.timeline.shift();
    }
  }

  /* ---------- seeding ---------- */

  function seedZones() {
    sim.zones = [
      { id: "zone-a", name: "Riverside Camp", x: 36, y: 54, population: 4200 },
      { id: "zone-b", name: "Hillview Shelter", x: 26, y: 44, population: 1800 },
      { id: "zone-c", name: "Dockside Clinic", x: 82, y: 58, population: 900 },
      { id: "zone-d", name: "Northgate Hall", x: 30, y: 22, population: 2600 },
      { id: "zone-e", name: "Eastfield Camp", x: 104, y: 36, population: 3100 }
    ];
  }

  function addSupplier(id, name, x, y, reliability, stock) {
    var bag = {};
    stock.forEach(function (pair) {
      bag[pair[0]] = pair[1];
    });

    sim.suppliers.push({
      id: id,
      name: name,
      x: x,
      y: y,
      status: "open",
      reliability: reliability,
      stock: bag
    });
  }

  function seedSuppliers() {
    addSupplier("S1", "Northgate Depot", 24, 14, 96, [["Water", 950], ["Food Rations", 720], ["Blankets", 540], ["Fuel", 300]]);
    addSupplier("S2", "Riverside Storage", 44, 32, 88, [["Water", 640], ["Food Rations", 410], ["Shelter Kits", 260]]);
    addSupplier("S3", "Central Medical Hub", 62, 40, 94, [["Medicine", 780], ["Water", 350], ["Blankets", 220]]);
    addSupplier("S4", "Hilltop Reserve", 18, 48, 81, [["Food Rations", 520], ["Blankets", 680], ["Shelter Kits", 340]]);
    addSupplier("S5", "Eastfield Logistics", 100, 52, 90, [["Water", 880], ["Fuel", 640], ["Food Rations", 300]]);
    addSupplier("S6", "Harbour Supply", 92, 66, 76, [["Medicine", 260], ["Shelter Kits", 420], ["Water", 300]]);
    addSupplier("S7", "Southgate Warehouse", 56, 70, 85, [["Food Rations", 610], ["Blankets", 380], ["Fuel", 220]]);
  }

  function addVehicle(id, callSign, type, capacity, speedKmh, x, y) {
    sim.vehicles.push({
      id: id,
      callSign: callSign,
      type: type,
      capacity: capacity,
      speedKmh: speedKmh,
      x: x,
      y: y,
      heading: 0,
      status: "idle",
      load: 0,
      item: null,
      orderId: null,
      route: null,
      travelledKm: 0
    });
  }

  function seedFleet() {
    addVehicle("V-101", "Aegis 1", "Truck", 800, 45, 24, 14);
    addVehicle("V-102", "Aegis 2", "Truck", 600, 48, 44, 32);
    addVehicle("V-103", "Aegis 3", "Van", 300, 58, 62, 40);
    addVehicle("V-104", "Aegis 4", "Heavy", 1200, 38, 18, 48);
    addVehicle("V-105", "Aegis 5", "Truck", 700, 44, 100, 52);
    addVehicle("V-106", "Aegis 6", "Van", 350, 60, 92, 66);
    addVehicle("V-107", "Aegis 7", "Heavy", 1000, 40, 56, 70);
    addVehicle("V-108", "Aegis 8", "Truck", 650, 46, 70, 30);
  }

  function addHazard(id, kind, label, x, y, radius, severity, driftX, driftY) {
    sim.hazards.push({
      id: id,
      kind: kind,
      label: label,
      x: x,
      y: y,
      radius: radius,
      severity: severity,
      age: 0,
      driftX: driftX,
      driftY: driftY
    });
  }

  function seedHazards() {
    addHazard("HZ-1", "storm", "Cyclone Vela", 86, 24, 16, 4, -0.3, 0.1);
    addHazard("HZ-2", "flood", "Kestrel Floodplain", 40, 56, 11, 4, 0.05, -0.04);
    addHazard("HZ-3", "fire", "Eastfield Fire", 98, 44, 7, 3, 0, 0.05);
    addHazard("HZ-4", "landslide", "North Ridge Slide", 52, 16, 5, 2, 0, 0);
  }

  function addAgent(id, name, role) {
    sim.agents[id] = { id: id, name: name, role: role, status: "idle", lastMessage: "Standing by.", handled: 0, lastActiveTick: -10 };
  }

  function seedAgents() {
    addAgent("orchestrator", "Coordinator", "Plans and delegates every relief request across the agent network.");
    addAgent("weather", "Weather Monitor", "Tracks storm cells, floods and blocked corridors.");
    addAgent("inventory", "Supply Scout", "Finds available stock across regional suppliers.");
    addAgent("route", "Route Safety", "Plans safe routes around hazards and closures.");
    addAgent("dispatch", "Fleet Dispatch", "Assigns vehicles and issues departure orders.");
    addAgent("tracking", "Delivery Tracker", "Follows vehicles and confirms delivery.");
  }

  /* ---------- orders ---------- */

  function createOrderInternal(item, quantity, zoneId, priority) {
    if (ITEMS.indexOf(item) < 0) {
      throw new Error("Unknown supply item.");
    }

    if (!(quantity >= 1 && quantity <= 20000)) {
      throw new Error("Quantity must be between 1 and 20000.");
    }

    var zone = null;
    sim.zones.forEach(function (z) {
      if (z.id === zoneId) {
        zone = z;
      }
    });

    if (!zone) {
      throw new Error("Unknown destination zone.");
    }

    var prio = priority === "critical" || priority === "high" ? priority : "normal";

    sim.nextOrderId++;
    var order = {
      id: sim.nextOrderId,
      code: "REQ-" + (1000 + sim.nextOrderId),
      item: item,
      quantity: quantity,
      allocated: 0,
      destination: zone.name,
      x: zone.x,
      y: zone.y,
      priority: prio,
      status: "queued",
      createdClock: clockText(sim.clock),
      deliveredClock: null,
      responseMinutes: 0,
      supplierId: null,
      supplierName: null,
      vehicleId: null,
      vehicleCallSign: null,
      route: null,
      progress: 0,
      etaMinutes: 0,
      note: null,
      createdTick: sim.tick,
      lastAttemptTick: sim.tick,
      timeline: []
    };

    addStep(order, "orchestrator", "Request received from relief team at " + zone.name + ". Priority " + prio + ".");
    sim.orders.push(order);

    act("orchestrator", "New request " + order.code + ": " + quantity + " × " + item + " to " + zone.name + " (" + prio + ").", prio === "critical" ? "critical" : "info", order.code);
    return order;
  }

  function resolveOrder(order) {
    order.lastAttemptTick = sim.tick;
    order.status = "sourcing";
    act("orchestrator", "Handling " + order.code + ": " + order.quantity + " units of " + order.item + " for " + order.destination + ".", "info", order.code);

    var candidates = sim.suppliers
      .filter(function (s) {
        return s.status === "open" && (s.stock[order.item] || 0) > 0;
      })
      .sort(function (a, b) {
        return (distance(a.x, a.y, order.x, order.y) - a.reliability * 0.15) -
          (distance(b.x, b.y, order.x, order.y) - b.reliability * 0.15);
      })
      .slice(0, 4);

    if (!candidates.length) {
      order.status = "blocked";
      order.note = "No supplier holds " + order.item + ".";
      addStep(order, "inventory", "No stock of " + order.item + " anywhere in the network.");
      act("inventory", "No supplier can supply " + order.item + " for " + order.code + ".", "critical", order.code);
      return;
    }

    var dispatched = false;
    var lastProblem = "";

    for (var c = 0; c < candidates.length; c++) {
      var supplier = candidates[c];
      var stock = supplier.stock[order.item];
      var allocation = Math.min(order.quantity, stock);
      var legDistance = round(distance(supplier.x, supplier.y, order.x, order.y), 1);

      addStep(order, "inventory", supplier.name + " holds " + stock + " units (" + legDistance + " km away). Allocating " + allocation + ".");
      act("inventory", "Reserved " + allocation + " units of " + order.item + " at " + supplier.name + " for " + order.code + ".", "info", order.code);
      sim.agents.inventory.handled++;

      var route = planRoute(supplier.x, supplier.y, order.x, order.y, sim.hazards);
      if (!route) {
        lastProblem = "No safe route from " + supplier.name + ".";
        addStep(order, "route", "Every corridor from " + supplier.name + " is blocked by hazard zones. Trying another supplier.");
        continue;
      }

      sim.agents.route.handled++;
      var routeMessage = route.crossesHazards.length === 0
        ? "Safe corridor found: " + route.distanceKm + " km, avoids all hazard cores. Risk " + route.riskScore + "%."
        : "Best corridor found: " + route.distanceKm + " km, clips " + route.crossesHazards.join(", ") + ". Risk " + route.riskScore + "%.";
      addStep(order, "route", routeMessage);
      act("route", routeMessage, "info", order.code);

      var vehicle = sim.vehicles
        .filter(function (v) {
          return v.status === "idle" && v.capacity >= Math.min(allocation, 200);
        })
        .sort(function (a, b) {
          return distance(a.x, a.y, supplier.x, supplier.y) - distance(b.x, b.y, supplier.x, supplier.y);
        })[0];

      if (!vehicle) {
        order.status = "awaiting_vehicle";
        order.note = "All suitable vehicles are committed.";
        addStep(order, "dispatch", "No idle vehicle with enough capacity. Order queued for the next window.");
        act("dispatch", "No vehicle free for " + order.code + ". Holding request.", "warn", order.code);
        return;
      }

      supplier.stock[order.item] = stock - allocation;
      order.allocated = allocation;
      order.supplierId = supplier.id;
      order.supplierName = supplier.name;
      order.vehicleId = vehicle.id;
      order.vehicleCallSign = vehicle.callSign;
      order.route = route;
      order.status = "in_transit";
      order.progress = 0;
      order.etaMinutes = Math.round((route.distanceKm / vehicle.speedKmh) * 60);
      order.note = allocation < order.quantity ? "Partial load: " + (order.quantity - allocation) + " units short." : null;
      route.etaMinutes = order.etaMinutes;

      vehicle.status = "in_transit";
      vehicle.load = allocation;
      vehicle.item = order.item;
      vehicle.orderId = order.id;
      vehicle.route = route;
      vehicle.travelledKm = 0;
      vehicle.x = supplier.x;
      vehicle.y = supplier.y;

      sim.agents.dispatch.handled++;
      var dispatchMessage = vehicle.callSign + " (" + vehicle.type + ", " + vehicle.capacity + " kg capacity) dispatched from " + supplier.name + ". ETA " + order.etaMinutes + " min.";
      addStep(order, "dispatch", dispatchMessage);
      act("dispatch", dispatchMessage, "success", order.code);

      if (allocation < order.quantity) {
        act("orchestrator", "Shortfall of " + (order.quantity - allocation) + " units on " + order.code + ". Flagged for resupply.", "warn", order.code);
      }

      dispatched = true;
      break;
    }

    if (!dispatched && order.status !== "awaiting_vehicle") {
      order.status = "blocked";
      order.note = lastProblem || "No route available.";
      addStep(order, "route", "No safe corridor available. Request remains blocked.");
      act("route", lastProblem + " " + order.code + " stays blocked.", "critical", order.code);
    }
  }

  function coordinateOrders() {
    sim.orders.forEach(function (order) {
      var retry = order.status === "blocked" || order.status === "awaiting_vehicle";
      if (order.status !== "queued" && !retry) {
        return;
      }

      if (retry && sim.tick - order.lastAttemptTick < 2) {
        return;
      }

      if (retry) {
        order.status = "queued";
      }

      resolveOrder(order);
    });
  }

  function pointAt(points, travelled) {
    var acc = 0;

    for (var i = 1; i < points.length; i++) {
      var a = points[i - 1];
      var b = points[i];
      var seg = distance(a[0], a[1], b[0], b[1]);

      if (acc + seg >= travelled || i === points.length - 1) {
        var t = seg <= 0 ? 1 : clamp((travelled - acc) / seg, 0, 1);
        return {
          x: a[0] + (b[0] - a[0]) * t,
          y: a[1] + (b[1] - a[1]) * t,
          heading: (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI
        };
      }

      acc += seg;
    }

    var last = points[points.length - 1];
    return { x: last[0], y: last[1], heading: 0 };
  }

  function moveVehicles() {
    sim.vehicles.forEach(function (v) {
      if (v.status !== "in_transit" || !v.route || v.route.points.length < 2) {
        return;
      }

      v.travelledKm += (v.speedKmh * MINUTES_PER_TICK) / 60;

      var order = null;
      if (v.orderId) {
        sim.orders.forEach(function (o) {
          if (o.id === v.orderId) {
            order = o;
          }
        });
      }

      if (v.travelledKm >= v.route.distanceKm) {
        var end = v.route.points[v.route.points.length - 1];
        v.x = end[0];
        v.y = end[1];
        v.status = "idle";
        v.load = 0;
        v.item = null;
        v.orderId = null;

        if (order) {
          order.status = "delivered";
          order.progress = 1;
          order.etaMinutes = 0;
          order.deliveredClock = clockText(sim.clock);
          order.responseMinutes = (sim.tick - order.createdTick) * MINUTES_PER_TICK;
          addStep(order, "tracking", "Delivered to " + order.destination + " at " + order.deliveredClock + ". " + order.allocated + " units handed over.");
          act("tracking", order.code + " delivered to " + order.destination + " in " + order.responseMinutes + " min.", "success", order.code);
          sim.agents.tracking.handled++;
          sim.agents.orchestrator.handled++;
        }

        v.route = null;
        v.travelledKm = 0;
        return;
      }

      var point = pointAt(v.route.points, v.travelledKm);
      v.x = round(point.x, 2);
      v.y = round(point.y, 2);
      v.heading = round(point.heading, 1);

      if (order && v.route.distanceKm > 0) {
        order.progress = round(v.travelledKm / v.route.distanceKm, 3);
        order.etaMinutes = Math.round(((v.route.distanceKm - v.travelledKm) / v.speedKmh) * 60);
      }
    });
  }

  /* ---------- weather and supply ---------- */

  function advanceWeather() {
    var cleared = [];

    sim.hazards.forEach(function (h) {
      h.age++;
      h.x = clamp(h.x + h.driftX, 4, WORLD_W - 4);
      h.y = clamp(h.y + h.driftY, 4, WORLD_H - 4);
      if (h.x <= 4 || h.x >= WORLD_W - 4) {
        h.driftX = -h.driftX;
      }
      if (h.y <= 4 || h.y >= WORLD_H - 4) {
        h.driftY = -h.driftY;
      }

      var canFade = h.kind !== "storm" && h.severity <= 3 && h.age > 8;
      if (canFade && Math.random() < 0.05) {
        cleared.push(h);
      }
    });

    cleared.forEach(function (gone) {
      var index = sim.hazards.indexOf(gone);
      if (index >= 0) {
        sim.hazards.splice(index, 1);
      }
      log("weather", "success", gone.label + " has cleared. Corridors near it reopened.");
    });

    if (Math.random() < 0.04 && sim.hazards.length < 9) {
      var kinds = ["flood", "fire", "storm"];
      var kind = kinds[randInt(0, kinds.length)];
      var prefix = kind === "flood" ? "Flash Flood " : kind === "fire" ? "Fire Front " : "Storm Band ";
      var label = prefix + String.fromCharCode(65 + randInt(0, 26));

      addHazard(
        "HZ-" + (100 + sim.nextEventId),
        kind,
        label,
        12 + Math.random() * 96,
        10 + Math.random() * 60,
        5 + Math.random() * 5,
        2 + randInt(0, 2),
        (Math.random() - 0.5) * 0.3,
        (Math.random() - 0.5) * 0.2
      );

      act("weather", "Detected new " + kind + " zone: " + label + ".", "warn");
      sim.agents.weather.handled++;
    }

    if (sim.tick % 6 === 0) {
      var cyclone = null;
      sim.hazards.forEach(function (h) {
        if (h.kind === "storm" && !cyclone) {
          cyclone = h;
        }
      });

      var message = cyclone
        ? "Cyclone Vela at " + fmt(cyclone.x) + "," + fmt(cyclone.y) + ", severity " + cyclone.severity + ". " + sim.hazards.length + " hazard zones tracked."
        : sim.hazards.length + " hazard zones tracked across the theatre.";

      act("weather", message, "info");
      sim.agents.weather.handled++;
    }
  }

  function replenishSuppliers() {
    sim.suppliers.forEach(function (s) {
      if (s.status !== "open") {
        return;
      }

      for (var i = 0; i < 2; i++) {
        var item = ITEMS[randInt(0, ITEMS.length)];
        var current = s.stock[item] || 0;
        s.stock[item] = Math.min(3000, current + randInt(20, 70));
      }
    });
  }

  function maybeGenerateRequest() {
    if (sim.tick % 4 !== 0) {
      return;
    }

    var active = 0;
    sim.orders.forEach(function (o) {
      if (o.status !== "delivered") {
        active++;
      }
    });

    if (active >= 5) {
      return;
    }

    var item = ITEMS[randInt(0, ITEMS.length)];
    var zone = sim.zones[randInt(0, sim.zones.length)];
    var quantity = 100 + randInt(0, 8) * 100;
    var roll = Math.random();
    var priority = roll < 0.2 ? "critical" : roll < 0.5 ? "high" : "normal";

    createOrderInternal(item, quantity, zone.id, priority);
  }

  /* ---------- public actions ---------- */

  function reset() {
    var speed = sim ? sim.speed : 1;
    sim = blankState();
    sim.speed = speed;
    sim.clock = new Date();
    sim.clock.setHours(6, 0, 0, 0);

    seedZones();
    seedSuppliers();
    seedFleet();
    seedHazards();
    seedAgents();

    log("orchestrator", "info", "Network online. " + sim.suppliers.length + " suppliers, " + sim.vehicles.length + " vehicles and " + Object.keys(sim.agents).length + " agents connected.");
    log("weather", "warn", "Cyclone Vela is 18 km off the coast and tracking inland.");

    createOrderInternal("Water", 500, "zone-a", "high");
    createOrderInternal("Medicine", 300, "zone-c", "critical");
    createOrderInternal("Blankets", 250, "zone-b", "normal");
  }

  function tick() {
    sim.tick++;
    sim.clock = new Date(sim.clock.getTime() + MINUTES_PER_TICK * 60000);

    advanceWeather();
    replenishSuppliers();
    coordinateOrders();
    moveVehicles();
    maybeGenerateRequest();
  }

  function injectStorm() {
    var cyclone = null;
    sim.hazards.forEach(function (h) {
      if (h.kind === "storm" && !cyclone) {
        cyclone = h;
      }
    });

    if (cyclone) {
      cyclone.severity = Math.min(5, cyclone.severity + 1);
      cyclone.radius = Math.min(26, cyclone.radius + 3);
    }

    addHazard(
      "HZ-" + (sim.nextEventId + 100),
      "storm",
      "Storm Cell " + String.fromCharCode(65 + randInt(0, 6)),
      20 + Math.random() * 80,
      14 + Math.random() * 52,
      7 + Math.random() * 6,
      3 + randInt(0, 2),
      (Math.random() - 0.5) * 0.4,
      (Math.random() - 0.5) * 0.3
    );

    var storm = sim.hazards[sim.hazards.length - 1];
    log("weather", "critical", "New storm cell formed at " + fmt(storm.x) + "," + fmt(storm.y) + " with radius " + fmt(storm.radius) + " km. Routes will reroute.");

    var router = sim.agents.route;
    router.handled++;
    router.lastActiveTick = sim.tick;
    router.lastMessage = "Re-evaluating corridors around " + storm.label + ".";
  }

  function setSpeed(value) {
    sim.speed = clamp(value | 0, 0, 8);
  }

  function computeStats() {
    var active = 0;
    var inTransit = 0;
    var delivered = 0;
    var blocked = 0;
    var deliveredUnits = 0;
    var responseSum = 0;
    var responseCount = 0;
    var committed = 0;
    var stockTotal = 0;

    sim.orders.forEach(function (o) {
      if (o.status !== "delivered") {
        active++;
      }
      if (o.status === "in_transit") {
        inTransit++;
      }
      if (o.status === "delivered") {
        delivered++;
        deliveredUnits += o.allocated;
        responseSum += o.responseMinutes;
        responseCount++;
      }
      if (o.status === "blocked") {
        blocked++;
      }
    });

    sim.vehicles.forEach(function (v) {
      if (v.status === "in_transit") {
        committed++;
      }
    });

    sim.suppliers.forEach(function (s) {
      ITEMS.forEach(function (item) {
        stockTotal += s.stock[item] || 0;
      });
    });

    var capacity = sim.suppliers.length * ITEMS.length * 1500;
    var coverage = capacity > 0 ? Math.round((100 * stockTotal) / capacity) : 0;

    return {
      active: active,
      inTransit: inTransit,
      delivered: delivered,
      blocked: blocked,
      deliveredUnits: deliveredUnits,
      responseMinutes: responseCount ? Math.round(responseSum / responseCount) : 0,
      coverage: Math.min(100, coverage),
      hazards: sim.hazards.length,
      fleet: sim.vehicles.length,
      committed: committed,
      fleetUse: sim.vehicles.length ? Math.round((100 * committed) / sim.vehicles.length) : 0
    };
  }

  function snapshot() {
    var agents = Object.keys(sim.agents).map(function (key) {
      var a = sim.agents[key];
      return {
        id: a.id,
        name: a.name,
        role: a.role,
        status: sim.tick - a.lastActiveTick <= 1 ? "working" : "idle",
        lastMessage: a.lastMessage,
        handled: a.handled
      };
    });

    return {
      tick: sim.tick,
      clock: clockText(sim.clock),
      date: dateText(sim.clock),
      speed: sim.speed,
      world: { width: WORLD_W, height: WORLD_H },
      geo: GEO,
      zones: sim.zones,
      hazards: sim.hazards,
      suppliers: sim.suppliers,
      vehicles: sim.vehicles,
      orders: sim.orders,
      events: sim.events,
      agents: agents,
      stats: computeStats()
    };
  }

  /* ---------- loop ---------- */

  reset();

  window.setInterval(function () {
    for (var i = 0; i < sim.speed; i++) {
      tick();
    }
  }, TICK_MS);

  window.AegisSim = {
    snapshot: snapshot,
    createOrder: createOrderInternal,
    setSpeed: setSpeed,
    injectStorm: injectStorm,
    reset: reset
  };
})();
