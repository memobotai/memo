import { Thread } from "@/components/thread";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useSidebarWidth } from "@/components/app-sidebar";

export function AssistantPage() {
  const sidebarWidth = useSidebarWidth();
  const availableWidth = `calc(100vw - ${sidebarWidth}px - 1.5rem)`;

  return (
    <TooltipProvider>
      <div 
        className="flex h-full min-h-0 flex-col px-3 pt-[3.75rem] pb-3"
        style={{ "--memo-thread-max-width": availableWidth } as React.CSSProperties}
      >
        <div className="min-h-0 flex-1 overflow-hidden rounded-xl bg-card">
          <Thread />
        </div>
      </div>
    </TooltipProvider>
  );
}
