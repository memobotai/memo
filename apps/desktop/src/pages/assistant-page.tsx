import { Thread } from "@/components/thread";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useSidebarWidth } from "@/components/app-sidebar";

export function AssistantPage() {
  const sidebarWidth = useSidebarWidth();
  const availableWidth = `min(45rem, calc(100vw - ${sidebarWidth}px - 1.5rem))`;

  return (
    <TooltipProvider>
      <div
        className="flex h-full min-h-0 flex-col bg-background pt-[3.75rem]"
        style={{ "--memo-thread-max-width": availableWidth } as React.CSSProperties}
      >
        <div className="mx-3 mb-3 min-h-0 flex-1 overflow-hidden rounded-lg bg-card">
          <Thread />
        </div>
      </div>
    </TooltipProvider>
  );
}
