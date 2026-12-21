/** Full-screen loading state shown while the app restores the session. */
export function AppLoading({ label = 'Restoring your session...' }: { label?: string }) {
  return (
    <div role="status" className="flex min-h-screen flex-col items-center justify-center gap-4">
      <img src="/favicon.svg" alt="" className="size-10" />
      <span className="font-semibold tracking-tight">FlowForge</span>
      <span
        aria-hidden
        className="size-5 animate-spin rounded-full border-2 border-muted border-t-primary motion-reduce:animate-none"
      />
      <span className="text-sm text-muted-foreground">{label}</span>
    </div>
  );
}
