export function DemoBanner() {
  return (
    <p className="fixed bottom-4 left-1/2 z-50 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-full border border-border bg-foreground px-4 py-2 text-center text-xs font-medium text-background shadow-lg">
      Demo with sample data.{' '}
      <a
        href="https://github.com/vaibhavhariramani/instaauto"
        className="underline underline-offset-2"
      >
        Get the code
      </a>
    </p>
  );
}
