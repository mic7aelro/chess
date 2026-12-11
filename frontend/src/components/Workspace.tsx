/** Board on the left, side panel on the right (stacked on phones). */
export function Workspace({ board, panel }: { board: React.ReactNode; panel: React.ReactNode }) {
  return (
    <div className="flex min-h-0 flex-col md:h-full md:flex-row">
      <section aria-label="Board" className="flex min-w-0 shrink-0 justify-center px-3 pt-2 md:h-full md:flex-1 md:px-4 md:py-4 lg:px-8">
        {board}
      </section>
      <aside className="min-h-[60vh] border-line bg-bg-1 max-md:border-t md:h-full md:min-h-0 md:w-[var(--panel-w)] md:shrink-0 md:border-l">
        {panel}
      </aside>
    </div>
  );
}
