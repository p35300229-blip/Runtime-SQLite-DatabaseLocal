using System;
using System.Threading;
using System.Threading.Tasks;

namespace Aegis
{
    public static class Program
    {
        private const string DefaultPrefix = "http://127.0.0.1:5099/";
        private const int TickMillis = 2000;

        public static int Main(string[] args)
        {
            string prefix = args.Length > 0 ? args[0] : DefaultPrefix;

            var sim = new Simulation();

            using (var server = new AegisServer(prefix, sim))
            using (var stop = new CancellationTokenSource())
            {
                Console.CancelKeyPress += (sender, e) =>
                {
                    e.Cancel = true;
                    stop.Cancel();
                    server.Stop();
                };

                try
                {
                    server.Start();
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine("[AEGIS] Could not start on " + prefix + ": " + ex.Message);
                    return 1;
                }

                Console.WriteLine("[AEGIS] Command dashboard: " + prefix);
                Console.WriteLine("[AEGIS] Agents: Coordinator, Weather, Supply, Route, Dispatch, Tracking.");
                Console.WriteLine("[AEGIS] Press Ctrl+C to stop.");

                Task ticker = Task.Run(() => TickLoop(sim, stop.Token));
                server.Run();

                stop.Cancel();
                try { ticker.Wait(2000); } catch (AggregateException) { }
            }

            Console.WriteLine("[AEGIS] Shut down.");
            return 0;
        }

        private static async Task TickLoop(Simulation sim, CancellationToken token)
        {
            while (!token.IsCancellationRequested)
            {
                try
                {
                    await Task.Delay(TickMillis, token).ConfigureAwait(false);
                }
                catch (OperationCanceledException)
                {
                    return;
                }

                int speed = sim.Speed;
                for (int i = 0; i < speed; i++)
                {
                    sim.Tick();
                }
            }
        }
    }
}
