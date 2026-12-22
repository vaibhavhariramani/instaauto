import { useState } from 'react';
import { toast } from 'sonner';
import { Contact, Download, Trash2 } from 'lucide-react';
import type { LeadDto } from '@instaauto/shared';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { EmptyState } from '@/components/shared/EmptyState';
import { useDeleteLead, useExportLeads, useLeads } from '@/api/leads';
import { extractErrorMessage } from '@/api/client';
import { timeAgo } from '@/utils/format';

export function LeadsPanel() {
  const { data: leads, isLoading } = useLeads();
  const exportLeads = useExportLeads();
  const deleteLead = useDeleteLead();
  const [deleting, setDeleting] = useState<LeadDto | null>(null);

  const handleExport = async () => {
    try {
      await exportLeads.mutateAsync();
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    try {
      await deleteLead.mutateAsync(deleting.id);
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setDeleting(null);
    }
  };

  if (isLoading) return <Skeleton className="h-96 w-full" />;
  if (!leads || leads.length === 0) {
    return (
      <EmptyState
        icon={Contact}
        title="No leads yet"
        description="Turn on the email or mobile number step in an automation, and answers show up here."
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm text-muted-foreground">
          Emails and numbers people gave your automations, newest first.
        </p>
        <Button variant="outline" onClick={handleExport} loading={exportLeads.isPending}>
          <Download className="h-4 w-4" /> Export CSV
        </Button>
      </div>
      <div className="rounded-2xl border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Person</TableHead>
              <TableHead>Email</TableHead>
              <TableHead>Mobile</TableHead>
              <TableHead>Automation</TableHead>
              <TableHead>Collected</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {leads.map((lead) => (
              <TableRow key={lead.id}>
                <TableCell className="font-medium">@{lead.username}</TableCell>
                <TableCell>{lead.email ?? '–'}</TableCell>
                <TableCell>{lead.phone ?? '–'}</TableCell>
                <TableCell className="text-muted-foreground">
                  {lead.automationName ?? 'Deleted'}
                </TableCell>
                <TableCell className="text-muted-foreground">{timeAgo(lead.createdAt)}</TableCell>
                <TableCell className="text-right">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Delete lead @${lead.username}`}
                    onClick={() => setDeleting(lead)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Delete this lead?"
        description={`The contact details of @${deleting?.username ?? ''} are removed for good. If they come back, your automations can ask again.`}
        confirmLabel="Delete"
        loading={deleteLead.isPending}
        onConfirm={handleDelete}
      />
    </div>
  );
}
