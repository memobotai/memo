import { ShieldAlertIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  respondToPermission,
  usePermissionRequests,
} from "@/lib/permission-requests";

export function PermissionPrompt() {
  const requests = usePermissionRequests();
  const request = requests[0];

  const respond = (allowed: boolean) => {
    if (!request) return;
    respondToPermission(request.id, allowed);
  };

  if (!request) return null;

  return (
    <section
      role="alertdialog"
      aria-label="Computer control approval"
      className="mb-2 grid gap-3 rounded-2xl border border-amber-500/35 bg-background/95 p-4 shadow-xl backdrop-blur"
    >
      <div className="flex items-start gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-amber-500/10 text-amber-600 dark:text-amber-400">
          <ShieldAlertIcon className="size-5" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">Allow this action?</p>
          <p className="text-xs text-muted-foreground">
            Memo wants to run this on your computer for this task.
          </p>
        </div>
      </div>

      <div className="bg-muted/60 rounded-lg p-3 text-sm">
        <p className="font-mono text-xs break-words">{request.command}</p>
        {request.cwd ? (
          <p className="text-muted-foreground mt-1 text-xs break-words">
            in {request.cwd}
          </p>
        ) : null}
        <p className="text-muted-foreground mt-2">
          Memo may run commands, capture visible screens, and send
          screenshots to the configured AI model until this response finishes.
        </p>
        <p className="text-muted-foreground mt-2">
          It may also click, type, press keys, and scroll.
        </p>
      </div>

      <p className="text-muted-foreground text-xs">
        This permission lasts for this turn and is never remembered.
      </p>

      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={() => respond(false)}>
          Deny
        </Button>
        <Button onClick={() => respond(true)}>Allow this turn</Button>
      </div>
    </section>
  );
}
