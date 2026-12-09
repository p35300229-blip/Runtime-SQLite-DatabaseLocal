using System;
using System.Collections.Generic;

namespace Aegis
{
    /// <summary>Plans a route on a grid and pushes the path away from hazards.</summary>
    public sealed class RouteAgent
    {
        public const double CellKm = 2.0;
        public const int GridW = 60;
        public const int GridH = 40;

        public RoutePlan? Plan(double sx, double sy, double gx, double gy, List<Hazard> hazards)
        {
            int n = GridW * GridH;
            var cost = new double[n];
            for (int i = 0; i < n; i++)
            {
                cost[i] = 1.0;
            }

            foreach (Hazard h in hazards)
            {
                int hx = CellX(h.X);
                int hy = CellY(h.Y);
                int r = (int)Math.Ceiling(h.Radius / CellKm) + 1;
                for (int dy = -r; dy <= r; dy++)
                {
                    for (int dx = -r; dx <= r; dx++)
                    {
                        int cx = hx + dx;
                        int cy = hy + dy;
                        if (cx < 0 || cy < 0 || cx >= GridW || cy >= GridH)
                        {
                            continue;
                        }

                        double wx = (cx + 0.5) * CellKm;
                        double wy = (cy + 0.5) * CellKm;
                        double d = Math.Sqrt((wx - h.X) * (wx - h.X) + (wy - h.Y) * (wy - h.Y));
                        if (d > h.Radius)
                        {
                            continue;
                        }

                        int idx = cy * GridW + cx;
                        double t = 1.0 - d / Math.Max(1.0, h.Radius);
                        if (h.Severity >= 4 && t > 0.5)
                        {
                            cost[idx] = double.PositiveInfinity;
                            continue;
                        }

                        double penalty = 1.0 + t * h.Severity * 2.2;
                        if (penalty > cost[idx])
                        {
                            cost[idx] = penalty;
                        }
                    }
                }
            }

            int start = CellY(sy) * GridW + CellX(sx);
            int goal = CellY(gy) * GridW + CellX(gx);
            if (double.IsPositiveInfinity(cost[start]))
            {
                cost[start] = 1.0;
            }
            if (double.IsPositiveInfinity(cost[goal]))
            {
                cost[goal] = 1.0;
            }

            var dist = new double[n];
            var prev = new int[n];
            var done = new bool[n];
            for (int i = 0; i < n; i++)
            {
                dist[i] = double.PositiveInfinity;
                prev[i] = -1;
            }

            dist[start] = 0;
            var queue = new PriorityQueue<int, double>();
            queue.Enqueue(start, 0);

            while (queue.TryDequeue(out int cur, out double curDist))
            {
                if (done[cur])
                {
                    continue;
                }

                done[cur] = true;
                if (cur == goal)
                {
                    break;
                }

                int cx = cur % GridW;
                int cy = cur / GridW;
                for (int dy = -1; dy <= 1; dy++)
                {
                    for (int dx = -1; dx <= 1; dx++)
                    {
                        if (dx == 0 && dy == 0)
                        {
                            continue;
                        }

                        int nx = cx + dx;
                        int ny = cy + dy;
                        if (nx < 0 || ny < 0 || nx >= GridW || ny >= GridH)
                        {
                            continue;
                        }

                        int ni = ny * GridW + nx;
                        if (double.IsPositiveInfinity(cost[ni]))
                        {
                            continue;
                        }

                        double step = (dx != 0 && dy != 0) ? 1.41421356 : 1.0;
                        double nd = curDist + step * cost[ni];
                        if (nd < dist[ni])
                        {
                            dist[ni] = nd;
                            prev[ni] = cur;
                            queue.Enqueue(ni, nd);
                        }
                    }
                }
            }

            if (double.IsPositiveInfinity(dist[goal]))
            {
                return null;
            }

            var cells = new List<int>();
            for (int at = goal; at != -1; at = prev[at])
            {
                cells.Add(at);
                if (at == start)
                {
                    break;
                }
            }
            cells.Reverse();

            var points = new List<double[]>();
            for (int i = 0; i < cells.Count; i++)
            {
                if (i % 2 == 0 || i == cells.Count - 1)
                {
                    int cx = cells[i] % GridW;
                    int cy = cells[i] / GridW;
                    points.Add(new[] { Math.Round((cx + 0.5) * CellKm, 1), Math.Round((cy + 0.5) * CellKm, 1) });
                }
            }

            points[0] = new[] { Math.Round(sx, 1), Math.Round(sy, 1) };
            points[points.Count - 1] = new[] { Math.Round(gx, 1), Math.Round(gy, 1) };

            double distance = 0;
            for (int i = 1; i < points.Count; i++)
            {
                distance += Distance(points[i - 1], points[i]);
            }

            double riskSum = 0;
            var crossed = new List<string>();
            foreach (double[] p in points)
            {
                foreach (Hazard h in hazards)
                {
                    double d = Math.Sqrt((p[0] - h.X) * (p[0] - h.X) + (p[1] - h.Y) * (p[1] - h.Y));
                    if (d < h.Radius)
                    {
                        riskSum += h.Severity * (1.0 - d / Math.Max(1.0, h.Radius));
                        if (!crossed.Contains(h.Label))
                        {
                            crossed.Add(h.Label);
                        }
                    }
                }
            }

            int risk = (int)Math.Min(100, Math.Round(riskSum / Math.Max(1, points.Count) * 70));

            return new RoutePlan
            {
                Points = points,
                DistanceKm = Math.Round(distance, 1),
                RiskScore = risk,
                CrossesHazards = crossed
            };
        }

        public static double Distance(double[] a, double[] b)
        {
            double dx = a[0] - b[0];
            double dy = a[1] - b[1];
            return Math.Sqrt(dx * dx + dy * dy);
        }

        private static int CellX(double x)
        {
            return (int)Math.Clamp(x / CellKm, 0, GridW - 1);
        }

        private static int CellY(double y)
        {
            return (int)Math.Clamp(y / CellKm, 0, GridH - 1);
        }
    }
}
