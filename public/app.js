(function () {
  "use strict";

  var NS = "http://www.w3.org/2000/svg";
  var MAP_W = 1200;
  var MAP_H = 800;

  var AGENT_TAG = {
    orchestrator: "ORC",
    weather: "WX",
    inventory: "INV",
    route: "RTE",
    dispatch: "FLT",
    tracking: "TRK"
  };

  var AGENT_NAME = {
    orchestrator: "Coordinator",
    weather: "Weather Monitor",
    inventory: "Supply Scout",
    route: "Route Safety",
    dispatch: "Fleet Dispatch",
    tracking: "Delivery Tracker"
  };

  var STATUS_TEXT = {
    queued: "Queued",
    sourcing: "Sourcing",
    awaiting_vehicle: "Awaiting Fleet",
    in_transit: "In Transit",
    delivered: "Delivered",
    blocked: "Blocked"
  };

  var STATUS_TONE = {
    queued: "neutral",
    sourcing: "info",
    awaiting_vehicle: "warning",
    in_transit: "info",
    delivered: "success",
    blocked: "critical"
  };

  var PRIORITY_TONE = { critical: "critical", high: "warning", normal: "neutral" };

  var HAZARD_COLOR = {
    storm: "#7c6df2",
    flood: "#2878c8",
    fire: "#dc4545",
    landslide: "#d97706",
    closure: "#dc4545"
  };

  var VIEW_META = {
    overview: ["Operations Overview", "Live theatre status and agent coordination"],
    world: ["World Map", "Theatre, agents and assets on a geographic map"],
    requests: ["Relief Requests", "Create, assign and track supply deliveries"],
    network: ["Supply Network", "Regional supplier stock and fleet availability"],
    agents: ["Agent Swarm", "Six specialised agents sharing one coordination loop"],
    events: ["Event Log", "Full collaboration trail across the agent network"]
  };

  var ICONS = {
    requests: '<svg viewBox="0 0 24 24"><path d="M8 4h8a1 1 0 0 1 1 1v15a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z"/><path d="M9 9h6M9 13h6M9 17h3"/></svg>',
    truck: '<svg viewBox="0 0 24 24"><path d="M3 7h11v9H3z"/><path d="M14 10h4l3 3v3h-7z"/><circle cx="7" cy="18" r="1.6"/><circle cx="17.5" cy="18" r="1.6"/></svg>',
    box: '<svg viewBox="0 0 24 24"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/></svg>',
    clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3 2"/></svg>',
    gauge: '<svg viewBox="0 0 24 24"><path d="M4 17a8 8 0 1 1 16 0"/><path d="M12 17l4-5"/></svg>',
    alert: '<svg viewBox="0 0 24 24"><path d="M12 4l8.5 15h-17z"/><path d="M12 10v4M12 17h.01"/></svg>'
  };

  var state = null;
  var selected = null;
  var local = window.AegisSim || null;
  var layers = null;
  var worldMap = null;
  var worldLayer = null;
  var worldFailed = false;
  var worldConfig = null;
  var configReady = false;
  var mapMode = null;
  var googleMap = null;
  var googleShapes = [];
  var googleInfo = null;
  var zonesLoaded = false;
  var activeView = "overview";
  var toastTimer = null;

  function $(id) {
    return document.getElementById(id);
  }

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function num(value) {
    return Number(value || 0).toLocaleString("en-US");
  }

  function svgEl(tag, attrs) {
    var el = document.createElementNS(NS, tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        el.setAttribute(key, attrs[key]);
      });
    }
    return el;
  }

  function toast(message, isError) {
    var el = $("toast");
    el.textContent = message;
    el.className = "toast show" + (isError ? " error" : "");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () {
      el.className = "toast";
    }, 3600);
  }

  // The public build runs the engine in the page. The server build has an API.
  function localAction(path, body) {
    return new Promise(function (resolve, reject) {
      try {
        if (path === "/api/state") {
          resolve(local.snapshot());
        } else if (path === "/api/speed") {
          local.setSpeed(body.value);
          resolve({ speed: body.value });
        } else if (path === "/api/simulate") {
          local.injectStorm();
          resolve({ ok: true });
        } else if (path === "/api/reset") {
          local.reset();
          resolve({ reset: true });
        } else if (path === "/api/requests") {
          resolve(local.createOrder(body.item, body.quantity, body.zone, body.priority));
        } else {
          reject(new Error("Unknown action."));
        }
      } catch (err) {
        reject(err);
      }
    });
  }

  function api(path, body) {
    if (local) {
      return localAction(path, body);
    }

    var options = body
      ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
      : { method: "GET" };

    return fetch(path, options).then(function (res) {
      return res.json().catch(function () {
        return {};
      }).then(function (data) {
        if (!res.ok) {
          throw new Error(data.error || ("Request failed (" + res.status + ")"));
        }
        return data;
      });
    });
  }

  function badge(text, tone) {
    return '<span class="badge ' + tone + '">' + esc(text) + "</span>";
  }

  function statusBadge(status) {
    return badge(STATUS_TEXT[status] || status, STATUS_TONE[status] || "neutral");
  }

  /* ---------------- views ---------------- */

  function switchView(name) {
    if (!VIEW_META[name]) {
      return;
    }

    activeView = name;

    Array.prototype.forEach.call(document.querySelectorAll(".nav-item"), function (btn) {
      btn.classList.toggle("active", btn.getAttribute("data-view") === name);
    });

    Array.prototype.forEach.call(document.querySelectorAll(".view"), function (section) {
      section.classList.toggle("active", section.getAttribute("data-view") === name);
    });

    $("viewTitle").textContent = VIEW_META[name][0];
    $("viewSub").textContent = VIEW_META[name][1];
    window.scrollTo({ top: 0, behavior: "smooth" });

    if (name === "world") {
      window.setTimeout(function () {
        if (worldMap) {
          worldMap.invalidateSize();
        }
        if (googleMap && window.google) {
          window.google.maps.event.trigger(googleMap, "resize");
        }
      }, 90);
    }
  }

  /* ---------------- map ---------------- */

  function initMap(world) {
    var root = $("map");
    root.setAttribute("viewBox", "0 0 " + MAP_W + " " + MAP_H);
    root.innerHTML = "";

    var k = MAP_W / (world.width || 120);
    var staticLayer = svgEl("g");
    var step = 10;

    for (var x = 0; x <= (world.width || 120); x += step) {
      staticLayer.appendChild(svgEl("line", {
        x1: x * k, y1: 0, x2: x * k, y2: MAP_H,
        "class": "grid-line" + (x % 40 === 0 ? " major" : "")
      }));
    }

    for (var y = 0; y <= (world.height || 80); y += step) {
      staticLayer.appendChild(svgEl("line", {
        x1: 0, y1: y * k, x2: MAP_W, y2: y * k,
        "class": "grid-line" + (y % 40 === 0 ? " major" : "")
      }));
    }

    layers = {
      k: k,
      routes: svgEl("g"),
      hazards: svgEl("g"),
      suppliers: svgEl("g"),
      zones: svgEl("g"),
      vehicles: svgEl("g")
    };

    root.appendChild(staticLayer);
    root.appendChild(layers.routes);
    root.appendChild(layers.hazards);
    root.appendChild(layers.suppliers);
    root.appendChild(layers.zones);
    root.appendChild(layers.vehicles);
  }

  function keyed(layer, items, keyOf, create, update) {
    var seen = {};

    items.forEach(function (item) {
      var key = keyOf(item);
      seen[key] = true;
      var el = layer.querySelector('[data-k="' + key + '"]');
      if (!el) {
        el = create(item);
        el.setAttribute("data-k", key);
        layer.appendChild(el);
      }
      update(el, item);
    });

    Array.prototype.slice.call(layer.children).forEach(function (child) {
      if (!seen[child.getAttribute("data-k")]) {
        layer.removeChild(child);
      }
    });
  }

  function createHazard() {
    var g = svgEl("g");
    g.appendChild(svgEl("circle", { "class": "hazard-ring" }));
    g.appendChild(svgEl("circle", { "class": "hazard-core" }));
    g.appendChild(svgEl("text", { "class": "hazard-label", "text-anchor": "middle" }));
    return g;
  }

  function updateHazard(g, h) {
    var k = layers.k;
    var cx = h.x * k;
    var cy = h.y * k;
    var r = h.radius * k;
    var color = HAZARD_COLOR[h.kind] || "#dc4545";
    var ring = g.children[0];
    var core = g.children[1];
    var label = g.children[2];

    ring.setAttribute("cx", cx);
    ring.setAttribute("cy", cy);
    ring.setAttribute("r", r);
    ring.style.fill = color;
    ring.style.stroke = color;

    core.setAttribute("cx", cx);
    core.setAttribute("cy", cy);
    core.setAttribute("r", r * 0.4);
    core.style.fill = color;

    label.setAttribute("x", cx);
    label.setAttribute("y", cy - r - 6);
    label.style.fill = color;
    label.textContent = h.label + " · sev " + h.severity;
  }

  function createSupplier() {
    var g = svgEl("g", { "class": "supplier-marker" });
    g.appendChild(svgEl("rect", { width: 16, height: 16, x: -8, y: -8 }));
    g.appendChild(svgEl("text", { y: 24, "text-anchor": "middle" }));
    return g;
  }

  function updateSupplier(g, sup) {
    g.setAttribute("transform", "translate(" + sup.x * layers.k + "," + sup.y * layers.k + ")");
    g.setAttribute("class", "supplier-marker" + (sup.status === "open" ? "" : " closed"));
    g.children[1].textContent = sup.name;
  }

  function createZone() {
    var g = svgEl("g", { "class": "zone-marker" });
    g.appendChild(svgEl("polygon", { points: "0,-9 9,0 0,9 -9,0" }));
    g.appendChild(svgEl("text", { y: 22, "text-anchor": "middle" }));
    return g;
  }

  function updateZone(g, zone) {
    g.setAttribute("transform", "translate(" + zone.x * layers.k + "," + zone.y * layers.k + ")");
    g.children[1].textContent = zone.name;
  }

  function createVehicle() {
    var g = svgEl("g", { "class": "vehicle-marker" });
    var rot = svgEl("g");
    rot.appendChild(svgEl("polygon", { points: "0,-9 7,8 0,4 -7,8", "class": "body" }));
    g.appendChild(rot);
    g.appendChild(svgEl("text", { "text-anchor": "middle", y: -14 }));
    return g;
  }

  function updateVehicle(g, v) {
    g.setAttribute("transform", "translate(" + v.x * layers.k + "," + v.y * layers.k + ")");
    g.setAttribute("class", "vehicle-marker " + (v.status === "idle" ? "idle" : "assigned"));
    g.children[0].setAttribute("transform", "rotate(" + (v.heading || 0) + ")");
    g.children[1].textContent = v.callSign;
  }

  function createRoute() {
    return svgEl("polyline", { "class": "route-line" });
  }

  function updateRoute(el, o) {
    var pts = (o.route && o.route.points ? o.route.points : []).map(function (p) {
      return (p[0] * layers.k) + "," + (p[1] * layers.k);
    }).join(" ");

    el.setAttribute("points", pts);
    var cls = "route-line";
    if (o.status === "delivered") {
      cls += " delivered";
    }
    if (selected === o.id) {
      cls += " selected";
    }
    el.setAttribute("class", cls);
  }

  function renderMap(data) {
    if (!layers) {
      initMap(data.world);
    }

    keyed(layers.hazards, data.hazards || [], function (h) { return h.id; }, createHazard, updateHazard);
    keyed(layers.suppliers, data.suppliers || [], function (s) { return s.id; }, createSupplier, updateSupplier);
    keyed(layers.zones, data.zones || [], function (z) { return z.id; }, createZone, updateZone);
    keyed(layers.vehicles, data.vehicles || [], function (v) { return v.id; }, createVehicle, updateVehicle);

    var routed = (data.orders || []).filter(function (o) {
      return o.route && o.route.points && o.route.points.length > 1 &&
        (o.status === "in_transit" || o.status === "delivered" || selected === o.id);
    });

    keyed(layers.routes, routed, function (o) { return "o" + o.id; }, createRoute, updateRoute);

    var active = (data.orders || []).filter(function (o) { return o.status === "in_transit"; }).length;
    $("mapChip").textContent = active + " active route" + (active === 1 ? "" : "s");
  }

  /* ---------------- overview ---------------- */

  function renderKpis(stats) {
    var tiles = [
      { label: "Active Requests", value: num(stats.active), sub: stats.blocked + " blocked", cls: "", icon: "requests" },
      { label: "In Transit", value: num(stats.inTransit), sub: stats.committed + " of " + stats.fleet + " vehicles out", cls: "green", icon: "truck" },
      { label: "Units Delivered", value: num(stats.deliveredUnits), sub: stats.delivered + " completed runs", cls: "violet", icon: "box" },
      { label: "Avg Response", value: num(stats.responseMinutes), unit: "min", sub: "request to handover", cls: "amber", icon: "clock" },
      { label: "Stock Coverage", value: num(stats.coverage), unit: "%", sub: "network reserve level", cls: "", icon: "gauge" },
      { label: "Hazard Zones", value: num(stats.hazards), sub: "storm · flood · fire", cls: "red", icon: "alert" }
    ];

    $("kpis").innerHTML = tiles.map(function (t) {
      return '<div class="kpi ' + t.cls + '">' +
        '<div class="kpi-icon">' + ICONS[t.icon] + "</div>" +
        "<div>" +
          '<div class="label">' + esc(t.label) + "</div>" +
          '<div class="value">' + esc(t.value) + (t.unit ? "<small>" + esc(t.unit) + "</small>" : "") + "</div>" +
          '<div class="sub">' + esc(t.sub) + "</div>" +
        "</div></div>";
    }).join("");
  }

  function agentRow(a) {
    var working = a.status === "working";
    return '<div class="agent-row ' + (working ? "working" : "") + '">' +
      '<div class="avatar">' + esc(AGENT_TAG[a.id] || a.id) + "</div>" +
      '<div class="agent-main">' +
        '<div class="agent-name"><span class="dot-status ' + (working ? "working" : "idle") + '"></span>' + esc(a.name) + "</div>" +
        '<div class="agent-msg">' + esc(a.lastMessage) + "</div>" +
      "</div></div>";
  }

  function renderAgentsOverview(agents) {
    $("agentSummary").textContent = agents.length + " agents connected · " +
      agents.filter(function (a) { return a.status === "working"; }).length + " active";
    $("agentsOverview").innerHTML = agents.map(agentRow).join("");
  }

  function eventRow(e, withLevel) {
    return '<div class="event-row ' + esc(e.level) + '">' +
      '<div class="time mono">' + esc(e.clock) + "</div>" +
      '<div class="who">' + esc(AGENT_TAG[e.agent] || e.agent) + "</div>" +
      (withLevel
        ? '<div class="cell-sub">' + esc(e.level) + "</div>"
        : '<div class="cell-sub">' + esc(AGENT_NAME[e.agent] || e.agent) + "</div>") +
      '<div class="msg">' + esc(e.message) + "</div></div>";
  }

  function renderFeed(events) {
    var feed = $("feedOverview");
    var scroll = feed.scrollTop;

    feed.innerHTML = (events || []).slice(0, 30).map(function (e) {
      return '<div class="event ' + esc(e.level) + '">' +
        '<div class="t mono">' + esc(e.clock) + "</div>" +
        '<div class="tag">' + esc(AGENT_TAG[e.agent] || e.agent) + "</div>" +
        '<div class="msg">' + esc(e.message) + "</div></div>";
    }).join("");

    feed.scrollTop = scroll;
  }

  /* ---------------- requests ---------------- */

  function orderRank(o) {
    var ranks = { in_transit: 0, awaiting_vehicle: 1, queued: 2, sourcing: 3, blocked: 4, delivered: 5 };
    return ranks[o.status] == null ? 6 : ranks[o.status];
  }

  function sortedOrders(data) {
    return (data.orders || []).slice().sort(function (a, b) {
      var d = orderRank(a) - orderRank(b);
      return d !== 0 ? d : b.id - a.id;
    });
  }

  function renderOrders(data) {
    var orders = sortedOrders(data);
    var active = orders.filter(function (o) { return o.status !== "delivered"; }).length;

    $("navRequestCount").textContent = active;
    $("ordersCaption").textContent = orders.length + " requests · " + active + " active";

    if (!orders.length) {
      $("ordersTable").querySelector("tbody").innerHTML =
        '<tr><td colspan="7"><div class="empty">No relief requests yet.</div></td></tr>';
      return;
    }

    $("ordersTable").querySelector("tbody").innerHTML = orders.map(function (o) {
      var assignment = "";
      if (o.supplierName) {
        assignment = '<div class="cell-strong">' + esc(o.supplierName) + "</div>" +
          '<div class="cell-sub">' + esc(o.vehicleCallSign || "No vehicle") + "</div>";
      } else {
        assignment = '<span class="cell-sub">' + (o.status === "blocked" ? "Agents blocked" : "Planning…") + "</span>";
      }

      var eta = "—";
      if (o.status === "in_transit") {
        eta = '<span class="mono">' + num(o.etaMinutes) + " min</span>" +
          '<div class="cell-sub">' + num(o.route ? o.route.distanceKm : 0) + " km</div>";
      } else if (o.status === "delivered") {
        eta = '<span class="mono">' + esc(o.deliveredClock) + "</span>" +
          '<div class="cell-sub">' + num(o.responseMinutes) + " min</div>";
      }

      return '<tr data-id="' + o.id + '" class="' + (selected === o.id ? "selected" : "") + '">' +
        '<td><div class="cell-strong mono">' + esc(o.code) + "</div>" +
          '<div class="cell-sub">' + esc(o.createdClock) + "</div></td>" +
        "<td>" + num(o.quantity) + " × " + esc(o.item) + "</td>" +
        "<td>" + esc(o.destination) + "</td>" +
        "<td>" + badge(o.priority.toUpperCase(), PRIORITY_TONE[o.priority] || "neutral") + "</td>" +
        "<td>" + statusBadge(o.status) + "</td>" +
        "<td>" + assignment + "</td>" +
        '<td class="mono">' + eta + "</td>" +
        "</tr>";
    }).join("");
  }

  function renderDetail(data) {
    var box = $("orderDetail");
    var order = (data.orders || []).filter(function (o) { return o.id === selected; })[0];

    if (!order) {
      box.innerHTML = '<div class="detail-empty">Select a request in the table to see its agent handoff.</div>';
      return;
    }

    var route = order.route;
    var facts = [
      ["Supply", num(order.quantity) + " × " + order.item],
      ["Destination", order.destination],
      ["Supplier", order.supplierName || "Not assigned"],
      ["Vehicle", order.vehicleCallSign || "Not assigned"],
      ["Distance", route ? num(route.distanceKm) + " km" : "—"],
      ["Route risk", route ? num(route.riskScore) + "%" : "—"]
    ];

    var timeline = (order.timeline || []).slice().reverse().map(function (step) {
      return '<div class="step"><div class="marker"></div><div class="step-body">' +
        '<div class="step-top"><span class="step-agent">' + esc(AGENT_NAME[step.agent] || step.agent) + "</span>" +
        '<span class="step-time">' + esc(step.clock) + "</span></div>" +
        '<div class="step-msg">' + esc(step.message) + "</div>" +
        "</div></div>";
    }).join("");

    box.innerHTML =
      '<div class="detail-head"><span class="detail-code">' + esc(order.code) + "</span>" +
        badge(order.priority.toUpperCase(), PRIORITY_TONE[order.priority] || "neutral") +
        statusBadge(order.status) +
      "</div>" +
      (order.note ? '<div class="cell-sub">' + esc(order.note) + "</div>" : "") +
      '<div class="detail-grid">' + facts.map(function (f) {
        return "<div><dt>" + esc(f[0]) + "</dt><dd>" + esc(f[1]) + "</dd></div>";
      }).join("") + "</div>" +
      '<div class="timeline">' + (timeline || '<div class="detail-empty">No agent steps yet.</div>') + "</div>";
  }

  /* ---------------- network ---------------- */

  function renderNetwork(data) {
    var suppliers = data.suppliers || [];
    var open = suppliers.filter(function (s) { return s.status === "open"; }).length;

    $("supplierCaption").textContent = suppliers.length + " suppliers · " + open + " online";
    $("supplierTable").querySelector("tbody").innerHTML = suppliers.map(function (s) {
      var chips = Object.keys(s.stock).map(function (item) {
        var qty = s.stock[item];
        var cls = qty <= 0 ? " stock-chip out" : (qty < 150 ? " stock-chip low" : " stock-chip");
        return '<span class="' + cls + '">' + esc(item) + " " + num(qty) + "</span>";
      }).join("");

      return "<tr>" +
        '<td><div class="cell-strong">' + esc(s.name) + '</div><div class="cell-sub">' + esc(s.id) + "</div></td>" +
        '<td class="mono">' + num(s.x) + ", " + num(s.y) + " km</td>" +
        '<td class="mono">' + num(s.reliability) + "%</td>" +
        '<td><span class="badge ' + (s.status === "open" ? "success" : "neutral") + '">' +
          (s.status === "open" ? "Open" : "Closed") + "</span></td>" +
        '<td><div class="stock-chips">' + chips + "</div></td>" +
        "</tr>";
    }).join("");

    var fleet = data.vehicles || [];
    var busy = fleet.filter(function (v) { return v.status === "in_transit"; }).length;

    $("fleetCaption").textContent = fleet.length + " vehicles · " + busy + " committed";
    $("fleetTable").querySelector("tbody").innerHTML = fleet.map(function (v) {
      var order = null;
      if (v.orderId) {
        order = (data.orders || []).filter(function (o) { return o.id === v.orderId; })[0] || null;
      }

      var assignment = v.status === "in_transit"
        ? '<div class="cell-strong">' + esc(v.item || "") + " · " + num(v.load) + " kg</div>" +
          '<div class="cell-sub">' + (order ? esc(order.code) + " → " + esc(order.destination) : "Assigned") + "</div>"
        : '<span class="cell-sub">Available</span>';

      var pct = order ? Math.round((order.progress || 0) * 100) : 0;
      var progress = v.status === "in_transit"
        ? '<div class="progress"><div class="bar"><i style="width:' + pct + '%"></i></div><span>' + pct + "%</span></div>"
        : '<span class="cell-sub">—</span>';

      return "<tr>" +
        "<td>" + esc(v.callSign) + '<div class="cell-sub mono">' + esc(v.id) + "</div></td>" +
        "<td>" + esc(v.type) + "</td>" +
        '<td class="mono">' + num(v.capacity) + " kg</td>" +
        '<td><span class="badge ' + (v.status === "in_transit" ? "info" : "neutral") + '">' +
          (v.status === "in_transit" ? "In Transit" : "Idle") + "</span></td>" +
        "<td>" + assignment + "</td>" +
        "<td>" + progress + "</td>" +
        "</tr>";
    }).join("");
  }

  /* ---------------- agents + events ---------------- */

  function renderAgentGrid(agents) {
    $("agentGrid").innerHTML = agents.map(function (a) {
      var working = a.status === "working";
      return '<div class="card agent-card">' +
        '<div class="top">' +
          '<div class="avatar">' + esc(AGENT_TAG[a.id] || a.id) + "</div>" +
          "<div><h3>" + esc(a.name) + '</h3><div class="role">' + esc(a.role) + "</div></div>" +
        "</div>" +
        '<div class="latest">' + esc(a.lastMessage) + "</div>" +
        '<div class="foot"><span class="badge ' + (working ? "success" : "neutral") + '">' +
          (working ? "Active" : "Standby") + "</span>" +
        "<span>" + num(a.handled) + " actions</span></div>" +
        "</div>";
    }).join("");
  }

  function renderEventLog(events) {
    $("eventCaption").textContent = (events || []).length + " events this session";
    $("eventLog").innerHTML = (events || []).map(function (e) {
      return eventRow(e, true);
    }).join("");
  }

  /* ---------------- world map ---------------- */

  var KM_PER_DEG_LAT = 110.574;
  var KM_PER_DEG_LON = 111.32;
  var MAP_LOAD_TIMEOUT = 12000;

  var THEATRE_COLOR = "#2878c8";
  var HAZARD_FALLBACK = "#dc4545";

  // One style table for both providers: pixels for Leaflet markers, metres for Google.
  var POINT_STYLE = {
    supplier: { stroke: "#2878c8", fill: "#ffffff", pixel: 6, meters: 900 },
    zone: { stroke: "#d97706", fill: "#fef5e7", pixel: 5, meters: 800 },
    vehicle: { stroke: "#16a36a", fill: "#16a36a", pixel: 5, meters: 700 },
    idle: { stroke: "#94a3b8", fill: "#ffffff", pixel: 5, meters: 700 }
  };

  function toLatLon(g, x, y) {
    var lat = g.lat0 - y / KM_PER_DEG_LAT;
    var lng = g.lon0 + x / (KM_PER_DEG_LON * Math.cos(lat * Math.PI / 180));
    return { lat: lat, lng: lng };
  }

  function coord(value, positive, negative) {
    return Math.abs(value).toFixed(3) + "° " + (value >= 0 ? positive : negative);
  }

  function initWorldMap(data) {
    if (mapMode || worldFailed || !data.geo) {
      return;
    }

    var key = worldConfig && worldConfig.googleMapsKey ? worldConfig.googleMapsKey : "";
    if (key) {
      mapMode = "google-loading";
      loadGoogleMaps(key).then(function () {
        createGoogleMap(data.geo);
        mapMode = "google";
        renderWorldMap(data);
      }).catch(function () {
        mapMode = null;
        startLeafletMap(data);
      });
      return;
    }

    startLeafletMap(data);
  }

  function loadGoogleMaps(key) {
    return new Promise(function (resolve, reject) {
      if (window.google && window.google.maps) {
        resolve();
        return;
      }

      var done = false;
      var timer = window.setTimeout(function () {
        if (!done) {
          done = true;
          reject(new Error("timeout"));
        }
      }, MAP_LOAD_TIMEOUT);

      window.__aegisMapsReady = function () {
        if (!done) {
          done = true;
          window.clearTimeout(timer);
          resolve();
        }
      };

      var script = document.createElement("script");
      script.src = "https://maps.googleapis.com/maps/api/js?key=" + encodeURIComponent(key) +
        "&v=weekly&loading=async&callback=__aegisMapsReady";
      script.async = true;
      script.onerror = function () {
        if (!done) {
          done = true;
          window.clearTimeout(timer);
          reject(new Error("script error"));
        }
      };
      document.head.appendChild(script);
    });
  }

  function startLeafletMap(data) {
    if (worldMap || worldFailed) {
      return;
    }

    if (!window.L) {
      worldFailed = true;
      $("worldFallback").hidden = false;
      return;
    }

    mapMode = "leaflet";

    var g = data.geo;
    var L = window.L;

    worldMap = L.map("worldMap", { zoomControl: true, minZoom: 2, maxZoom: 12 });

    var tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    });

    var tileErrors = 0;
    tiles.on("tileerror", function () {
      tileErrors++;
      if (tileErrors >= 3) {
        $("worldFallback").hidden = false;
      }
    });
    tiles.on("tileload", function () {
      if (tileErrors >= 3) {
        $("worldFallback").hidden = true;
      }
    });

    tiles.addTo(worldMap);
    worldLayer = L.layerGroup().addTo(worldMap);

    var sw = toLatLon(g, 0, g.height);
    var ne = toLatLon(g, g.width, 0);
    worldMap.fitBounds(L.latLngBounds(sw, ne).pad(0.55));

    window.setTimeout(function () {
      worldMap.invalidateSize();
    }, 120);
  }

  function renderWorldMap(data) {
    if (activeView !== "world" || !configReady || !data.geo) {
      return;
    }

    if (!mapMode) {
      initWorldMap(data);
    }

    if (mapMode === "leaflet" && worldLayer) {
      renderLeafletMap(worldScene(data));
    } else if (mapMode === "google" && googleMap) {
      renderGoogleMap(worldScene(data));
    }
  }

  // One description of the map contents, shared by both providers.
  function worldScene(data) {
    var g = data.geo;
    var scene = {
      sw: toLatLon(g, 0, g.height),
      ne: toLatLon(g, g.width, 0),
      label: "Theatre · " + num(g.width) + " × " + num(g.height) + " km",
      areas: [],
      points: [],
      lines: [],
      routes: 0
    };

    (data.hazards || []).forEach(function (h) {
      scene.areas.push({
        at: toLatLon(g, h.x, h.y),
        radiusKm: h.radius,
        color: HAZARD_COLOR[h.kind] || HAZARD_FALLBACK,
        label: h.label + " · severity " + h.severity
      });
    });

    (data.suppliers || []).forEach(function (s) {
      scene.points.push({
        kind: "supplier",
        at: toLatLon(g, s.x, s.y),
        label: s.name + " · " + s.status
      });
    });

    (data.zones || []).forEach(function (z) {
      scene.points.push({
        kind: "zone",
        at: toLatLon(g, z.x, z.y),
        label: z.name + " · " + num(z.population) + " people"
      });
    });

    (data.vehicles || []).forEach(function (v) {
      var moving = v.status === "in_transit";
      scene.points.push({
        kind: moving ? "vehicle" : "idle",
        at: toLatLon(g, v.x, v.y),
        label: v.callSign + " · " + (moving ? (v.item || "in transit") : "idle")
      });
    });

    (data.orders || []).forEach(function (o) {
      if (!o.route || !o.route.points || o.route.points.length < 2) {
        return;
      }
      if (o.status !== "in_transit" && selected !== o.id) {
        return;
      }

      scene.lines.push({
        path: o.route.points.map(function (p) { return toLatLon(g, p[0], p[1]); }),
        selected: selected === o.id,
        label: o.code + " · " + o.item
      });

      if (o.status === "in_transit") {
        scene.routes++;
      }
    });

    return scene;
  }

  function setWorldChip(provider, routes) {
    $("worldChip").textContent = provider + " · " + routes + " live route" + (routes === 1 ? "" : "s");
  }

  function renderLeafletMap(scene) {
    var L = window.L;
    worldLayer.clearLayers();

    L.rectangle(L.latLngBounds(scene.sw, scene.ne), {
      color: THEATRE_COLOR, weight: 1.5, dashArray: "6 6", fillColor: THEATRE_COLOR, fillOpacity: 0.04
    }).bindTooltip(scene.label).addTo(worldLayer);

    scene.areas.forEach(function (a) {
      L.circle(a.at, {
        radius: a.radiusKm * 1000, color: a.color, weight: 1.4, dashArray: "5 5",
        fillColor: a.color, fillOpacity: 0.15
      }).bindTooltip(a.label).addTo(worldLayer);
    });

    scene.lines.forEach(function (line) {
      L.polyline(line.path, {
        color: THEATRE_COLOR, weight: line.selected ? 3 : 2, opacity: 0.75
      }).bindTooltip(line.label).addTo(worldLayer);
    });

    scene.points.forEach(function (p) {
      var style = POINT_STYLE[p.kind];
      L.circleMarker(p.at, {
        radius: style.pixel, color: style.stroke, weight: 2, fillColor: style.fill, fillOpacity: 1
      }).bindTooltip(p.label).addTo(worldLayer);
    });

    setWorldChip("OpenStreetMap", scene.routes);
  }

  function createGoogleMap(g) {
    googleMap = new google.maps.Map($("worldMap"), {
      center: toLatLon(g, g.width / 2, g.height / 2),
      mapTypeControl: false,
      streetViewControl: false,
      fullscreenControl: false,
      clickableIcons: false,
      gestureHandling: "greedy"
    });

    googleMap.fitBounds(new google.maps.LatLngBounds(
      toLatLon(g, 0, g.height),
      toLatLon(g, g.width, 0)
    ), 60);

    window.setTimeout(function () {
      google.maps.event.trigger(googleMap, "resize");
    }, 120);
  }

  function bindGoogleInfo(shape, html) {
    shape.addListener("click", function (event) {
      if (!googleInfo) {
        googleInfo = new google.maps.InfoWindow();
      }
      googleInfo.setContent(html);
      googleInfo.setPosition(event.latLng);
      googleInfo.open({ map: googleMap });
    });
  }

  function renderGoogleMap(scene) {
    googleShapes.forEach(function (shape) { shape.setMap(null); });
    googleShapes = [];

    function add(shape, label) {
      googleShapes.push(shape);
      if (label) {
        bindGoogleInfo(shape, label);
      }
    }

    add(new google.maps.Rectangle({
      map: googleMap,
      bounds: { north: scene.ne.lat, south: scene.sw.lat, east: scene.ne.lng, west: scene.sw.lng },
      strokeColor: THEATRE_COLOR, strokeOpacity: 0.9, strokeWeight: 1.5,
      fillColor: THEATRE_COLOR, fillOpacity: 0.04
    }), scene.label);

    scene.areas.forEach(function (a) {
      add(new google.maps.Circle({
        map: googleMap,
        center: a.at,
        radius: a.radiusKm * 1000,
        strokeColor: a.color, strokeOpacity: 0.65, strokeWeight: 1.4,
        fillColor: a.color, fillOpacity: 0.15
      }), a.label);
    });

    scene.lines.forEach(function (line) {
      add(new google.maps.Polyline({
        map: googleMap,
        path: line.path,
        strokeColor: THEATRE_COLOR,
        strokeOpacity: 0.8,
        strokeWeight: line.selected ? 4 : 2.5
      }), line.label);
    });

    scene.points.forEach(function (p) {
      var style = POINT_STYLE[p.kind];
      add(new google.maps.Circle({
        map: googleMap,
        center: p.at,
        radius: style.meters,
        strokeColor: style.stroke, strokeOpacity: 1, strokeWeight: 2,
        fillColor: style.fill, fillOpacity: 1
      }), p.label);
    });

    setWorldChip("Google Maps", scene.routes);
  }

  function distanceToCentre(point, g) {
    var dx = point.x - g.width / 2;
    var dy = point.y - g.height / 2;
    return Math.sqrt(dx * dx + dy * dy);
  }

  function renderWorldFacts(data) {
    if (!data.geo) {
      return;
    }

    var g = data.geo;
    var centre = toLatLon(g, g.width / 2, g.height / 2);
    var suppliers = data.suppliers || [];
    var nearest = suppliers.slice().sort(function (a, b) {
      return distanceToCentre(a, g) - distanceToCentre(b, g);
    }).slice(0, 4);

    $("worldAreaCaption").textContent =
      "Geographic placement of the " + num(g.width) + " × " + num(g.height) + " km area";

    var facts = [
      ["Region", g.region + " · " + g.country],
      ["Centre", coord(centre.lat, "N", "S") + ", " + coord(centre.lng, "E", "W")],
      ["Area", num(g.width) + " × " + num(g.height) + " km · " + num(g.width * g.height) + " km²"],
      ["Hazards", num((data.hazards || []).length)],
      ["Suppliers online", num(suppliers.filter(function (s) { return s.status === "open"; }).length) + " of " + num(suppliers.length)],
      ["Vehicles", num((data.vehicles || []).length)]
    ];

    $("worldFacts").innerHTML = facts.map(function (f) {
      return "<div><dt>" + esc(f[0]) + "</dt><dd>" + esc(f[1]) + "</dd></div>";
    }).join("");

    $("worldAssets").innerHTML = nearest.map(function (s) {
      return '<div class="agent-row">' +
        '<div class="avatar">' + esc(s.id) + "</div>" +
        '<div class="agent-main">' +
          '<div class="agent-name"><span class="dot-status ' + (s.status === "open" ? "open" : "idle") + '"></span>' + esc(s.name) + "</div>" +
          '<div class="agent-msg">' + num(Math.round(distanceToCentre(s, g))) + " km from centre · " + num(s.reliability) + "% reliability</div>" +
        "</div></div>";
    }).join("");
  }

  /* ---------------- shared ---------------- */

  function renderSpeed(speed) {
    Array.prototype.forEach.call(document.querySelectorAll("#speed button"), function (btn) {
      btn.classList.toggle("active", Number(btn.getAttribute("data-speed")) === speed);
    });
  }

  function fillZones(zones) {
    if (zonesLoaded || !zones || !zones.length) {
      return;
    }

    zonesLoaded = true;
    $("zoneSelect").innerHTML = zones.map(function (z) {
      return '<option value="' + esc(z.id) + '">' + esc(z.name) + "</option>";
    }).join("");
  }

  function render() {
    if (!state) {
      return;
    }

    $("clock").textContent = state.clock;
    $("date").textContent = state.date;
    $("theatreCaption").textContent =
      num(state.world.width) + " × " + num(state.world.height) + " km · hazards drift · routes recompute";
    $("sidebarTick").textContent = "tick " + num(state.tick);
    $("sidebarAgents").textContent = (state.agents || []).length + " agents";

    renderSpeed(state.speed);
    fillZones(state.zones);

    renderKpis(state.stats);
    renderWorldFacts(state);
    renderWorldMap(state);
    renderAgentsOverview(state.agents || []);
    renderFeed(state.events);
    renderMap(state);
    renderOrders(state);
    renderDetail(state);
    renderNetwork(state);
    renderAgentGrid(state.agents || []);
    renderEventLog(state.events);
  }

  /* ---------------- polling ---------------- */

  function setOnline(isOnline) {
    var pill = $("livePill");
    var label = pill.querySelector("span");

    if (isOnline) {
      pill.classList.remove("offline");
      label.textContent = "LIVE";
    } else {
      pill.classList.add("offline");
      label.textContent = "RECONNECTING";
    }
  }

  function poll() {
    api("/api/state")
      .then(function (data) {
        state = data;
        setOnline(true);
        render();
      })
      .catch(function () {
        setOnline(false);
      })
      .then(function () {
        window.setTimeout(poll, 1000);
      });
  }

  /* ---------------- events ---------------- */

  function bind() {
    // Google calls this when the API key is rejected. Fall back to the open map.
    window.gm_authFailure = function () {
      if (!state) {
        return;
      }

      var el = $("worldMap");
      if (el) {
        el.innerHTML = "";
      }

      googleMap = null;
      googleShapes = [];
      googleInfo = null;
      mapMode = null;
      worldFailed = false;

      startLeafletMap(state);
      renderWorldMap(state);
    };

    $("nav").addEventListener("click", function (e) {
      var btn = e.target.closest(".nav-item");
      if (btn) {
        switchView(btn.getAttribute("data-view"));
      }
    });

    document.addEventListener("click", function (e) {
      var jump = e.target.closest("[data-goto]");
      if (jump) {
        switchView(jump.getAttribute("data-goto"));
      }
    });

    $("speed").addEventListener("click", function (e) {
      var btn = e.target.closest("button[data-speed]");
      if (!btn) {
        return;
      }

      var value = Number(btn.getAttribute("data-speed"));
      api("/api/speed", { value: value }).then(function () {
        if (state) {
          state.speed = value;
          renderSpeed(value);
        }
      }).catch(function (err) {
        toast(err.message, true);
      });
    });

    $("injectStorm").addEventListener("click", function () {
      api("/api/simulate", {}).then(function () {
        toast("Storm cell injected. Route Safety is re-planning corridors.");
      }).catch(function (err) {
        toast(err.message, true);
      });
    });

    $("resetBtn").addEventListener("click", function () {
      api("/api/reset", {}).then(function () {
        selected = null;
        toast("Simulation reset. Agents restarted.");
      }).catch(function (err) {
        toast(err.message, true);
      });
    });

    $("ordersTable").addEventListener("click", function (e) {
      var row = e.target.closest("tr[data-id]");
      if (!row) {
        return;
      }

      var id = Number(row.getAttribute("data-id"));
      selected = selected === id ? null : id;
      render();
    });

    $("requestForm").addEventListener("submit", function (e) {
      e.preventDefault();

      var payload = {
        item: $("itemSelect").value,
        quantity: Number($("qtyInput").value),
        zone: $("zoneSelect").value,
        priority: $("prioritySelect").value
      };

      api("/api/requests", payload).then(function (order) {
        toast("Request " + order.code + " accepted. Coordinator is on it.");
      }).catch(function (err) {
        toast(err.message, true);
      });
    });
  }

  function loadConfig() {
    if (local) {
      worldConfig = {};
      configReady = true;
      return Promise.resolve();
    }

    return fetch("/api/config")
      .then(function (res) { return res.json(); })
      .catch(function () { return {}; })
      .then(function (data) { worldConfig = data || {}; configReady = true; });
  }

  bind();
  loadConfig().then(poll);
})();
