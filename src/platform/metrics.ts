// Valores em segundos. Os rótulos vêm das rotas registradas e operações do código.
const bounds = [
  0.0005, 0.001, 0.0025, 0.005, 0.01, 0.015, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10,
];

class Duration {
  count = 0;
  sum = 0;
  errors = 0;
  buckets = bounds.map(() => 0);

  observe(seconds: number, failed: boolean) {
    this.count++;
    this.sum += seconds;
    if (failed) this.errors++;
    for (let i = 0; i < bounds.length; i++) {
      if (seconds <= bounds[i]) this.buckets[i]++;
    }
  }
}

export class Metrics {
  private readonly durations = new Map<string, Duration>();
  private readonly events = new Map<string, number>();

  constructor(events: string[] = []) {
    for (const event of events) this.events.set(event, 0);
  }

  recordEvent(event: string) {
    const count = this.events.get(event);
    if (count !== undefined) this.events.set(event, count + 1);
  }

  duration(kind: 'http' | 'rpc' | 'internal', operation: string) {
    const labels = `kind="${kind}",operation=${JSON.stringify(operation)}`;
    let series = this.durations.get(labels);
    if (!series) {
      series = new Duration();
      this.durations.set(labels, series);
    }
    return series;
  }

  render(): string {
    const name = 'erp_request_duration_seconds';
    const lines = [`# TYPE ${name} histogram`];
    for (const [labels, series] of this.durations) {
      bounds.forEach((bound, i) => {
        lines.push(`${name}_bucket{${labels},le="${bound}"} ${series.buckets[i]}`);
      });
      lines.push(
        `${name}_bucket{${labels},le="+Inf"} ${series.count}`,
        `${name}_count{${labels}} ${series.count}`,
        `${name}_sum{${labels}} ${series.sum}`,
      );
    }
    lines.push('# TYPE erp_request_errors_total counter');
    for (const [labels, series] of this.durations) {
      lines.push(`erp_request_errors_total{${labels}} ${series.errors}`);
    }
    lines.push('# TYPE erp_events_total counter');
    for (const [event, count] of this.events) {
      lines.push(`erp_events_total{event=${JSON.stringify(event)}} ${count}`);
    }
    return `${lines.join('\n')}\n`;
  }
}
