export function Meter({
  value,
  target,
  label,
  hint,
}: {
  value: number;
  target: number;
  label: string;
  hint: string;
}) {
  const pct = target === 0 ? 0 : Math.min(100, Math.round((value / target) * 100));
  return (
    <div className="space-y-2">
      <div className="flex items-end justify-between gap-3">
        <p className="font-heading text-4xl leading-none tracking-tight">
          {value}
          <span className="text-lg text-muted-foreground">/{target}</span>
        </p>
        <p className="text-right text-sm font-medium">{label}</p>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-secondary" role="meter" aria-valuenow={value} aria-valuemin={0} aria-valuemax={target} aria-label={label}>
        <div
          className="h-full rounded-full bg-primary transition-[width]"
          style={{ width: value > 0 ? `max(${pct}%, 0.4rem)` : "0%" }}
        />
      </div>
      <p className="text-sm text-muted-foreground">{hint}</p>
    </div>
  );
}
