using System;
using System.Collections.Generic;
using System.Linq;

namespace Aegis
{
    /// <summary>Shared state plus the multi-agent coordination loop.</summary>
    public sealed class Simulation
    {
        public const int SimMinutesPerTick = 5;
        public const double WorldW = 120.0;
        public const double WorldH = 80.0;

        // Geography of the simulated theatre (north-west corner).
        public const double GeoLat0 = 10.96;
        public const double GeoLon0 = 123.35;
        public const string GeoRegion = "Cebu Island";
        public const string GeoCountry = "Philippines";

        private readonly object gate = new object();
        private readonly Random rng = new Random();
        private readonly RouteAgent router = new RouteAgent();

        private readonly List<Supplier> suppliers = new List<Supplier>();
        private readonly List<Vehicle> vehicles = new List<Vehicle>();
        private readonly List<Hazard> hazards = new List<Hazard>();
        private readonly List<ReliefOrder> orders = new List<ReliefOrder>();
        private readonly List<OrderEvent> events = new List<OrderEvent>();
        private readonly Dictionary<string, AgentInfo> agents = new Dictionary<string, AgentInfo>();
        private readonly List<Zone> zones = new List<Zone>();

        private int tick;
        private int nextOrderId;
        private int nextEventId;
        private DateTimeOffset clock;
        private volatile int speed = 1;

        public Simulation()
        {
            Reset();
        }

        public int Speed
        {
            get { return speed; }
            set { speed = Math.Clamp(value, 0, 8); }
        }

        public void Reset()
        {
            lock (gate)
            {
                suppliers.Clear();
                vehicles.Clear();
                hazards.Clear();
                orders.Clear();
                events.Clear();
                agents.Clear();
                zones.Clear();

                tick = 0;
                nextOrderId = 0;
                nextEventId = 0;
                clock = DateTimeOffset.Now.Date.AddHours(6);

                SeedZones();
                SeedSuppliers();
                SeedFleet();
                SeedHazards();
                SeedAgents();

                Log("orchestrator", "info", "Network online. " + suppliers.Count + " suppliers, " + vehicles.Count + " vehicles and " + agents.Count + " agents connected.");
                Log("weather", "warn", "Cyclone Vela is 18 km off the coast and tracking inland.");

                CreateOrderInternal("Water", 500, "zone-a", "high");
                CreateOrderInternal("Medicine", 300, "zone-c", "critical");
                CreateOrderInternal("Blankets", 250, "zone-b", "normal");
            }
        }

        public void Tick()
        {
            lock (gate)
            {
                tick++;
                clock = clock.AddMinutes(SimMinutesPerTick);

                AdvanceWeather();
                ReplenishSuppliers();
                CoordinateOrders();
                MoveVehicles();
                MaybeGenerateRequest();
            }
        }

        // ---------- public actions ----------

        public object Snapshot()
        {
            lock (gate)
            {
                int tickNow = tick;
                var agentView = agents.Values
                    .Select(a => new
                    {
                        a.Id,
                        a.Name,
                        a.Role,
                        status = (tickNow - a.LastActiveTick) <= 1 ? "working" : "idle",
                        a.LastMessage,
                        a.Handled
                    })
                    .ToList();

                return new
                {
                    tick = tickNow,
                    clock = clock.ToString("HH:mm"),
                    date = clock.ToString("dd MMM yyyy"),
                    speed = Speed,
                    world = new { width = WorldW, height = WorldH },
                    geo = new
                    {
                        lat0 = GeoLat0,
                        lon0 = GeoLon0,
                        width = WorldW,
                        height = WorldH,
                        region = GeoRegion,
                        country = GeoCountry
                    },
                    zones,
                    hazards,
                    suppliers,
                    vehicles,
                    orders,
                    events,
                    agents = agentView,
                    stats = ComputeStats()
                };
            }
        }

        public ReliefOrder CreateOrder(string item, int quantity, string zoneId, string priority)
        {
            lock (gate)
            {
                return CreateOrderInternal(item, quantity, zoneId, priority);
            }
        }

        public void InjectStorm()
        {
            lock (gate)
            {
                Hazard? cyclone = hazards.FirstOrDefault(h => h.Kind == "storm");
                if (cyclone != null)
                {
                    cyclone.Severity = Math.Min(5, cyclone.Severity + 1);
                    cyclone.Radius = Math.Min(26, cyclone.Radius + 3);
                }

                var storm = new Hazard
                {
                    Id = "HZ-" + (nextEventId + 100),
                    Kind = "storm",
                    Label = "Storm Cell " + (char)('A' + rng.Next(6)),
                    X = 20 + rng.NextDouble() * 80,
                    Y = 14 + rng.NextDouble() * 52,
                    Radius = 7 + rng.NextDouble() * 6,
                    Severity = 3 + rng.Next(2),
                    DriftX = (rng.NextDouble() - 0.5) * 0.4,
                    DriftY = (rng.NextDouble() - 0.5) * 0.3
                };

                hazards.Add(storm);
                Log("weather", "critical", "New storm cell formed at " + Fmt(storm.X) + "," + Fmt(storm.Y) + " with radius " + Fmt(storm.Radius) + " km. Routes will reroute.");
                agents["route"].Handled++;
                agents["route"].LastActiveTick = tick;
                agents["route"].LastMessage = "Re-evaluating corridors around " + storm.Label + ".";
            }
        }

        /// <summary>Field teams keep raising new needs while the crisis runs.</summary>
        private void MaybeGenerateRequest()
        {
            if (tick % 4 != 0)
            {
                return;
            }

            int active = orders.Count(o => o.Status != "delivered");
            if (active >= 5)
            {
                return;
            }

            string item = SupplyItems.All[rng.Next(SupplyItems.All.Length)];
            Zone zone = zones[rng.Next(zones.Count)];
            int quantity = 100 + rng.Next(8) * 100;
            string priority = rng.NextDouble() < 0.2 ? "critical" : (rng.NextDouble() < 0.5 ? "high" : "normal");

            CreateOrderInternal(item, quantity, zone.Id, priority);
        }

        // ---------- seeding ----------

        private void SeedZones()
        {
            zones.Add(new Zone { Id = "zone-a", Name = "Riverside Camp", X = 36, Y = 54, Population = 4200 });
            zones.Add(new Zone { Id = "zone-b", Name = "Hillview Shelter", X = 26, Y = 44, Population = 1800 });
            zones.Add(new Zone { Id = "zone-c", Name = "Dockside Clinic", X = 82, Y = 58, Population = 900 });
            zones.Add(new Zone { Id = "zone-d", Name = "Northgate Hall", X = 30, Y = 22, Population = 2600 });
            zones.Add(new Zone { Id = "zone-e", Name = "Eastfield Camp", X = 104, Y = 36, Population = 3100 });
        }

        private void SeedSuppliers()
        {
            AddSupplier("S1", "Northgate Depot", 24, 14, 96, new[]
            {
                ("Water", 950), ("Food Rations", 720), ("Blankets", 540), ("Fuel", 300)
            });
            AddSupplier("S2", "Riverside Storage", 44, 32, 88, new[]
            {
                ("Water", 640), ("Food Rations", 410), ("Shelter Kits", 260)
            });
            AddSupplier("S3", "Central Medical Hub", 62, 40, 94, new[]
            {
                ("Medicine", 780), ("Water", 350), ("Blankets", 220)
            });
            AddSupplier("S4", "Hilltop Reserve", 18, 48, 81, new[]
            {
                ("Food Rations", 520), ("Blankets", 680), ("Shelter Kits", 340)
            });
            AddSupplier("S5", "Eastfield Logistics", 100, 52, 90, new[]
            {
                ("Water", 880), ("Fuel", 640), ("Food Rations", 300)
            });
            AddSupplier("S6", "Harbour Supply", 92, 66, 76, new[]
            {
                ("Medicine", 260), ("Shelter Kits", 420), ("Water", 300)
            });
            AddSupplier("S7", "Southgate Warehouse", 56, 70, 85, new[]
            {
                ("Food Rations", 610), ("Blankets", 380), ("Fuel", 220)
            });
        }

        private void AddSupplier(string id, string name, double x, double y, int reliability, (string, int)[] stock)
        {
            var supplier = new Supplier
            {
                Id = id,
                Name = name,
                X = x,
                Y = y,
                Reliability = reliability,
                Status = "open"
            };

            foreach ((string, int) pair in stock)
            {
                supplier.Stock[pair.Item1] = pair.Item2;
            }

            suppliers.Add(supplier);
        }

        private void SeedFleet()
        {
            AddVehicle("V-101", "Aegis 1", "Truck", 800, 45, 24, 14);
            AddVehicle("V-102", "Aegis 2", "Truck", 600, 48, 44, 32);
            AddVehicle("V-103", "Aegis 3", "Van", 300, 58, 62, 40);
            AddVehicle("V-104", "Aegis 4", "Heavy", 1200, 38, 18, 48);
            AddVehicle("V-105", "Aegis 5", "Truck", 700, 44, 100, 52);
            AddVehicle("V-106", "Aegis 6", "Van", 350, 60, 92, 66);
            AddVehicle("V-107", "Aegis 7", "Heavy", 1000, 40, 56, 70);
            AddVehicle("V-108", "Aegis 8", "Truck", 650, 46, 70, 30);
        }

        private void AddVehicle(string id, string callSign, string type, int capacity, double speedKmh, double x, double y)
        {
            vehicles.Add(new Vehicle
            {
                Id = id,
                CallSign = callSign,
                Type = type,
                Capacity = capacity,
                SpeedKmh = speedKmh,
                X = x,
                Y = y,
                Status = "idle"
            });
        }

        private void SeedHazards()
        {
            hazards.Add(new Hazard { Id = "HZ-1", Kind = "storm", Label = "Cyclone Vela", X = 86, Y = 24, Radius = 16, Severity = 4, DriftX = -0.30, DriftY = 0.10 });
            hazards.Add(new Hazard { Id = "HZ-2", Kind = "flood", Label = "Kestrel Floodplain", X = 40, Y = 56, Radius = 11, Severity = 4, DriftX = 0.05, DriftY = -0.04 });
            hazards.Add(new Hazard { Id = "HZ-3", Kind = "fire", Label = "Eastfield Fire", X = 98, Y = 44, Radius = 7, Severity = 3, DriftX = 0.0, DriftY = 0.05 });
            hazards.Add(new Hazard { Id = "HZ-4", Kind = "landslide", Label = "North Ridge Slide", X = 52, Y = 16, Radius = 5, Severity = 2, DriftX = 0.0, DriftY = 0.0 });
        }

        private void SeedAgents()
        {
            AddAgent("orchestrator", "Coordinator", "Plans and delegates every relief request across the agent network.");
            AddAgent("weather", "Weather Monitor", "Tracks storm cells, floods and blocked corridors.");
            AddAgent("inventory", "Supply Scout", "Finds available stock across regional suppliers.");
            AddAgent("route", "Route Safety", "Plans safe routes around hazards and closures.");
            AddAgent("dispatch", "Fleet Dispatch", "Assigns vehicles and issues departure orders.");
            AddAgent("tracking", "Delivery Tracker", "Follows vehicles and confirms delivery.");
        }

        private void AddAgent(string id, string name, string role)
        {
            agents[id] = new AgentInfo { Id = id, Name = name, Role = role, Status = "idle", LastMessage = "Standing by." };
        }

        // ---------- simulation steps ----------

        private void AdvanceWeather()
        {
            var cleared = new List<Hazard>();

            foreach (Hazard h in hazards)
            {
                h.Age++;
                h.X = Math.Clamp(h.X + h.DriftX, 4, WorldW - 4);
                h.Y = Math.Clamp(h.Y + h.DriftY, 4, WorldH - 4);
                if (h.X <= 4 || h.X >= WorldW - 4)
                {
                    h.DriftX = -h.DriftX;
                }
                if (h.Y <= 4 || h.Y >= WorldH - 4)
                {
                    h.DriftY = -h.DriftY;
                }

                bool canFade = h.Kind != "storm" && h.Severity <= 3 && h.Age > 8;
                if (canFade && rng.NextDouble() < 0.05)
                {
                    cleared.Add(h);
                }
            }

            foreach (Hazard gone in cleared)
            {
                hazards.Remove(gone);
                Log("weather", "success", gone.Label + " has cleared. Corridors near it reopened.");
            }

            if (rng.NextDouble() < 0.04 && hazards.Count < 9)
            {
                string[] kinds = { "flood", "fire", "storm" };
                string kind = kinds[rng.Next(kinds.Length)];
                var hazard = new Hazard
                {
                    Id = "HZ-" + (100 + nextEventId),
                    Kind = kind,
                    Label = (kind == "flood" ? "Flash Flood " : kind == "fire" ? "Fire Front " : "Storm Band ") + (char)('A' + rng.Next(26)),
                    X = 12 + rng.NextDouble() * 96,
                    Y = 10 + rng.NextDouble() * 60,
                    Radius = 5 + rng.NextDouble() * 5,
                    Severity = 2 + rng.Next(2),
                    DriftX = (rng.NextDouble() - 0.5) * 0.3,
                    DriftY = (rng.NextDouble() - 0.5) * 0.2
                };
                hazards.Add(hazard);
                Act("weather", "Detected new " + kind + " zone: " + hazard.Label + ".", "warn");
                agents["weather"].Handled++;
            }

            if (tick % 6 == 0)
            {
                Hazard? cyclone = hazards.FirstOrDefault(h => h.Kind == "storm");
                string message = cyclone != null
                    ? "Cyclone Vela at " + Fmt(cyclone.X) + "," + Fmt(cyclone.Y) + ", severity " + cyclone.Severity + ". " + hazards.Count + " hazard zones tracked."
                    : hazards.Count + " hazard zones tracked across the theatre.";
                Act("weather", message, "info");
                agents["weather"].Handled++;
            }
        }

        private void ReplenishSuppliers()
        {
            foreach (Supplier s in suppliers)
            {
                if (s.Status != "open")
                {
                    continue;
                }

                for (int i = 0; i < 2; i++)
                {
                    string item = SupplyItems.All[rng.Next(SupplyItems.All.Length)];
                    int current = s.Stock.TryGetValue(item, out int value) ? value : 0;
                    s.Stock[item] = Math.Min(3000, current + rng.Next(20, 70));
                }
            }
        }

        private void CoordinateOrders()
        {
            foreach (ReliefOrder order in orders)
            {
                bool retry = order.Status == "blocked" || order.Status == "awaiting_vehicle";
                if (order.Status != "queued" && !retry)
                {
                    continue;
                }

                if (retry && tick - order.LastAttemptTick < 2)
                {
                    continue;
                }

                if (retry)
                {
                    order.Status = "queued";
                }

                ResolveOrder(order);
            }
        }

        private void ResolveOrder(ReliefOrder order)
        {
            order.LastAttemptTick = tick;
            order.Status = "sourcing";
            Act("orchestrator", "Handling " + order.Code + ": " + order.Quantity + " units of " + order.Item + " for " + order.Destination + ".", "info", order.Code);

            List<Supplier> candidates = suppliers
                .Where(s => s.Status == "open" && s.Stock.TryGetValue(order.Item, out int q) && q > 0)
                .OrderBy(s => Distance(s.X, s.Y, order.X, order.Y) - (s.Reliability * 0.15))
                .Take(4)
                .ToList();

            if (candidates.Count == 0)
            {
                order.Status = "blocked";
                order.Note = "No supplier holds " + order.Item + ".";
                AddStep(order, "inventory", "No stock of " + order.Item + " anywhere in the network.");
                Act("inventory", "No supplier can supply " + order.Item + " for " + order.Code + ".", "critical", order.Code);
                return;
            }

            bool dispatched = false;
            string lastProblem = "";

            foreach (Supplier supplier in candidates)
            {
                int stock = supplier.Stock[order.Item];
                int allocation = Math.Min(order.Quantity, stock);
                double legDistance = Math.Round(Distance(supplier.X, supplier.Y, order.X, order.Y), 1);

                AddStep(order, "inventory", supplier.Name + " holds " + stock + " units (" + legDistance + " km away). Allocating " + allocation + ".");
                Act("inventory", "Reserved " + allocation + " units of " + order.Item + " at " + supplier.Name + " for " + order.Code + ".", "info", order.Code);
                agents["inventory"].Handled++;

                RoutePlan? route = router.Plan(supplier.X, supplier.Y, order.X, order.Y, hazards);
                if (route == null)
                {
                    lastProblem = "No safe route from " + supplier.Name + ".";
                    AddStep(order, "route", "Every corridor from " + supplier.Name + " is blocked by hazard zones. Trying another supplier.");
                    continue;
                }

                agents["route"].Handled++;
                string routeMessage = route.CrossesHazards.Count == 0
                    ? "Safe corridor found: " + route.DistanceKm + " km, avoids all hazard cores. Risk " + route.RiskScore + "%."
                    : "Best corridor found: " + route.DistanceKm + " km, clips " + string.Join(", ", route.CrossesHazards) + ". Risk " + route.RiskScore + "%.";
                AddStep(order, "route", routeMessage);
                Act("route", routeMessage, "info", order.Code);

                Vehicle? vehicle = vehicles
                    .Where(v => v.Status == "idle")
                    .OrderBy(v => Distance(v.X, v.Y, supplier.X, supplier.Y))
                    .FirstOrDefault(v => v.Capacity >= Math.Min(allocation, 200));

                if (vehicle == null)
                {
                    order.Status = "awaiting_vehicle";
                    order.Note = "All suitable vehicles are committed.";
                    AddStep(order, "dispatch", "No idle vehicle with enough capacity. Order queued for the next window.");
                    Act("dispatch", "No vehicle free for " + order.Code + ". Holding request.", "warn", order.Code);
                    return;
                }

                // commit
                supplier.Stock[order.Item] = stock - allocation;
                order.Allocated = allocation;
                order.SupplierId = supplier.Id;
                order.SupplierName = supplier.Name;
                order.VehicleId = vehicle.Id;
                order.VehicleCallSign = vehicle.CallSign;
                order.Route = route;
                order.Status = "in_transit";
                order.Progress = 0;
                order.EtaMinutes = Math.Round(route.DistanceKm / vehicle.SpeedKmh * 60);
                order.Note = allocation < order.Quantity ? "Partial load: " + (order.Quantity - allocation) + " units short." : null;
                route.EtaMinutes = order.EtaMinutes;

                vehicle.Status = "in_transit";
                vehicle.Load = allocation;
                vehicle.Item = order.Item;
                vehicle.OrderId = order.Id;
                vehicle.Route = route;
                vehicle.TravelledKm = 0;
                vehicle.X = supplier.X;
                vehicle.Y = supplier.Y;

                agents["dispatch"].Handled++;
                string dispatchMessage = vehicle.CallSign + " (" + vehicle.Type + ", " + vehicle.Capacity + " kg capacity) dispatched from " + supplier.Name + ". ETA " + order.EtaMinutes + " min.";
                AddStep(order, "dispatch", dispatchMessage);
                Act("dispatch", dispatchMessage, "success", order.Code);

                if (allocation < order.Quantity)
                {
                    Act("orchestrator", "Shortfall of " + (order.Quantity - allocation) + " units on " + order.Code + ". Flagged for resupply.", "warn", order.Code);
                }

                dispatched = true;
                break;
            }

            if (!dispatched && order.Status != "awaiting_vehicle")
            {
                order.Status = "blocked";
                order.Note = lastProblem.Length > 0 ? lastProblem : "No route available.";
                AddStep(order, "route", "No safe corridor available. Request remains blocked.");
                Act("route", lastProblem + " " + order.Code + " stays blocked.", "critical", order.Code);
            }
        }

        private void MoveVehicles()
        {
            foreach (Vehicle v in vehicles)
            {
                if (v.Status != "in_transit" || v.Route == null || v.Route.Points.Count < 2)
                {
                    continue;
                }

                double stepKm = v.SpeedKmh * SimMinutesPerTick / 60.0;
                v.TravelledKm += stepKm;

                ReliefOrder? order = v.OrderId.HasValue ? orders.FirstOrDefault(o => o.Id == v.OrderId.Value) : null;

                if (v.TravelledKm >= v.Route.DistanceKm)
                {
                    double[] end = v.Route.Points[v.Route.Points.Count - 1];
                    v.X = end[0];
                    v.Y = end[1];
                    v.Status = "idle";
                    v.Load = 0;
                    v.Item = null;
                    v.OrderId = null;

                    if (order != null)
                    {
                        order.Status = "delivered";
                        order.Progress = 1;
                        order.EtaMinutes = 0;
                        order.DeliveredClock = clock.ToString("HH:mm");
                        order.ResponseMinutes = (tick - order.CreatedTick) * SimMinutesPerTick;
                        AddStep(order, "tracking", "Delivered to " + order.Destination + " at " + order.DeliveredClock + ". " + order.Allocated + " units handed over.");
                        Act("tracking", order.Code + " delivered to " + order.Destination + " in " + order.ResponseMinutes + " min.", "success", order.Code);
                        agents["tracking"].Handled++;
                        agents["orchestrator"].Handled++;
                    }

                    v.Route = null;
                    v.TravelledKm = 0;
                    continue;
                }

                double heading;
                double[] point = PointAt(v.Route.Points, v.TravelledKm, out heading);
                v.X = Math.Round(point[0], 2);
                v.Y = Math.Round(point[1], 2);
                v.Heading = Math.Round(heading, 1);

                if (order != null && v.Route.DistanceKm > 0)
                {
                    order.Progress = Math.Round(v.TravelledKm / v.Route.DistanceKm, 3);
                    order.EtaMinutes = Math.Round((v.Route.DistanceKm - v.TravelledKm) / v.SpeedKmh * 60);
                }
            }
        }

        private static double[] PointAt(List<double[]> points, double travelled, out double heading)
        {
            double acc = 0;
            for (int i = 1; i < points.Count; i++)
            {
                double[] a = points[i - 1];
                double[] b = points[i];
                double seg = Math.Sqrt((a[0] - b[0]) * (a[0] - b[0]) + (a[1] - b[1]) * (a[1] - b[1]));
                if (acc + seg >= travelled || i == points.Count - 1)
                {
                    double t = seg <= 0 ? 1 : Math.Clamp((travelled - acc) / seg, 0, 1);
                    heading = Math.Atan2(b[1] - a[1], b[0] - a[0]) * 180.0 / Math.PI;
                    return new[]
                    {
                        a[0] + (b[0] - a[0]) * t,
                        a[1] + (b[1] - a[1]) * t
                    };
                }
                acc += seg;
            }

            heading = 0;
            double[] last = points[points.Count - 1];
            return new[] { last[0], last[1] };
        }

        // ---------- helpers ----------

        private ReliefOrder CreateOrderInternal(string item, int quantity, string zoneId, string priority)
        {
            if (Array.IndexOf(SupplyItems.All, item) < 0)
            {
                throw ApiException.BadRequest("Unknown supply item.");
            }

            if (quantity < 1 || quantity > 20000)
            {
                throw ApiException.BadRequest("Quantity must be between 1 and 20000.");
            }

            Zone? zone = zones.FirstOrDefault(z => z.Id == zoneId);
            if (zone == null)
            {
                throw ApiException.BadRequest("Unknown destination zone.");
            }

            string prio = priority == "critical" || priority == "high" ? priority : "normal";

            nextOrderId++;
            var order = new ReliefOrder
            {
                Id = nextOrderId,
                Code = "REQ-" + (1000 + nextOrderId),
                Item = item,
                Quantity = quantity,
                Destination = zone.Name,
                X = zone.X,
                Y = zone.Y,
                Priority = prio,
                Status = "queued",
                CreatedClock = clock.ToString("HH:mm"),
                CreatedTick = tick,
                LastAttemptTick = tick
            };

            AddStep(order, "orchestrator", "Request received from relief team at " + zone.Name + ". Priority " + prio + ".");
            orders.Add(order);

            Act("orchestrator", "New request " + order.Code + ": " + quantity + " × " + item + " to " + zone.Name + " (" + prio + ").", prio == "critical" ? "critical" : "info", order.Code);
            return order;
        }

        private void AddStep(ReliefOrder order, string agent, string message)
        {
            order.Timeline.Add(new TimelineStep { Clock = clock.ToString("HH:mm"), Agent = agent, Message = message });
            if (order.Timeline.Count > 20)
            {
                order.Timeline.RemoveAt(0);
            }
        }

        private void Act(string agentId, string message, string level, string? orderCode = null)
        {
            if (!agents.TryGetValue(agentId, out AgentInfo? agent))
            {
                return;
            }

            agent.LastMessage = message;
            agent.LastActiveTick = tick;
            Log(agentId, level, message, orderCode);
        }

        private void Log(string agentId, string level, string message, string? orderCode = null)
        {
            nextEventId++;
            events.Insert(0, new OrderEvent
            {
                Id = nextEventId,
                Tick = tick,
                Clock = clock.ToString("HH:mm"),
                Agent = agentId,
                Level = level,
                Message = message,
                OrderCode = orderCode
            });

            if (events.Count > 160)
            {
                events.RemoveRange(150, events.Count - 150);
            }
        }

        private object ComputeStats()
        {
            int active = orders.Count(o => o.Status != "delivered");
            int inTransit = orders.Count(o => o.Status == "in_transit");
            int delivered = orders.Count(o => o.Status == "delivered");
            int blocked = orders.Count(o => o.Status == "blocked");
            int committed = vehicles.Count(v => v.Status == "in_transit");
            double deliveredUnits = orders.Where(o => o.Status == "delivered").Sum(o => o.Allocated);
            double responseMinutes = delivered > 0 ? Math.Round(orders.Where(o => o.Status == "delivered").Average(o => o.ResponseMinutes)) : 0;
            int stockTotal = suppliers.Sum(s => s.Stock.Values.Sum());
            int stockCapacity = suppliers.Count * SupplyItems.All.Length * 1500;
            int coverage = stockCapacity > 0 ? (int)Math.Round(100.0 * stockTotal / stockCapacity) : 0;

            return new
            {
                active,
                inTransit,
                delivered,
                blocked,
                deliveredUnits,
                responseMinutes,
                coverage = Math.Min(100, coverage),
                hazards = hazards.Count,
                fleet = vehicles.Count,
                committed,
                fleetUse = vehicles.Count > 0 ? (int)Math.Round(100.0 * committed / vehicles.Count) : 0
            };
        }

        private static double Distance(double ax, double ay, double bx, double by)
        {
            return Math.Sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by));
        }

        private static string Fmt(double value)
        {
            return Math.Round(value, 1).ToString("0.#");
        }
    }
}
