using System;
using System.Collections.Generic;

namespace Aegis
{
    public static class SupplyItems
    {
        public static readonly string[] All =
        {
            "Water", "Food Rations", "Medicine", "Blankets", "Fuel", "Shelter Kits"
        };
    }

    public sealed class Supplier
    {
        public string Id { get; set; } = "";
        public string Name { get; set; } = "";
        public double X { get; set; }
        public double Y { get; set; }
        public string Status { get; set; } = "open";
        public int Reliability { get; set; } = 95;
        public Dictionary<string, int> Stock { get; set; } = new Dictionary<string, int>();
    }

    public sealed class Vehicle
    {
        public string Id { get; set; } = "";
        public string CallSign { get; set; } = "";
        public string Type { get; set; } = "Truck";
        public int Capacity { get; set; }
        public double SpeedKmh { get; set; } = 45;
        public double X { get; set; }
        public double Y { get; set; }
        public double Heading { get; set; }
        public string Status { get; set; } = "idle";
        public int Load { get; set; }
        public string? Item { get; set; }
        public int? OrderId { get; set; }
        public RoutePlan? Route { get; set; }
        public double TravelledKm { get; set; }
    }

    public sealed class Hazard
    {
        public string Id { get; set; } = "";
        public string Kind { get; set; } = "flood";
        public string Label { get; set; } = "";
        public double X { get; set; }
        public double Y { get; set; }
        public double Radius { get; set; }
        public int Severity { get; set; }
        public int Age { get; set; }
        public double DriftX { get; set; }
        public double DriftY { get; set; }
    }

    public sealed class RoutePlan
    {
        public List<double[]> Points { get; set; } = new List<double[]>();
        public double DistanceKm { get; set; }
        public double EtaMinutes { get; set; }
        public int RiskScore { get; set; }
        public List<string> CrossesHazards { get; set; } = new List<string>();
    }

    public sealed class TimelineStep
    {
        public string Clock { get; set; } = "";
        public string Agent { get; set; } = "";
        public string Message { get; set; } = "";
    }

    public sealed class ReliefOrder
    {
        public int Id { get; set; }
        public string Code { get; set; } = "";
        public string Item { get; set; } = "";
        public int Quantity { get; set; }
        public int Allocated { get; set; }
        public string Destination { get; set; } = "";
        public double X { get; set; }
        public double Y { get; set; }
        public string Priority { get; set; } = "normal";
        public string Status { get; set; } = "queued";
        public string CreatedClock { get; set; } = "";
        public string? DeliveredClock { get; set; }
        public int ResponseMinutes { get; set; }
        public string? SupplierId { get; set; }
        public string? SupplierName { get; set; }
        public string? VehicleId { get; set; }
        public string? VehicleCallSign { get; set; }
        public RoutePlan? Route { get; set; }
        public double Progress { get; set; }
        public double EtaMinutes { get; set; }
        public string? Note { get; set; }
        public int CreatedTick { get; set; }
        public int LastAttemptTick { get; set; }
        public List<TimelineStep> Timeline { get; set; } = new List<TimelineStep>();
    }

    public sealed class OrderEvent
    {
        public int Id { get; set; }
        public int Tick { get; set; }
        public string Clock { get; set; } = "";
        public string Agent { get; set; } = "";
        public string Level { get; set; } = "info";
        public string Message { get; set; } = "";
        public string? OrderCode { get; set; }
    }

    public sealed class AgentInfo
    {
        public string Id { get; set; } = "";
        public string Name { get; set; } = "";
        public string Role { get; set; } = "";
        public string Status { get; set; } = "idle";
        public string LastMessage { get; set; } = "";
        public int Handled { get; set; }
        public int LastActiveTick { get; set; } = -10;
    }

    public sealed class Zone
    {
        public string Id { get; set; } = "";
        public string Name { get; set; } = "";
        public double X { get; set; }
        public double Y { get; set; }
        public int Population { get; set; }
    }
}
