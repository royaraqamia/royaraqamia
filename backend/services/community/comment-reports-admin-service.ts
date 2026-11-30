import type { CommentReportsAdminRepository } from '@/backend/repositories/community/comment-reports-admin-repository';
import type { PostEngagementRepository } from '@/backend/repositories/blogpress/post-engagement-repository';
import {
  CommentReportSnapshotSchema,
  type CommentReportRow,
} from '@/shared/contracts/comment-reports';

type Row = Awaited<ReturnType<CommentReportsAdminRepository['get']>>;

/** The queue's rules: validate a frozen snapshot on the way out, decide once. */
export class CommentReportsAdminService {
  constructor(
    private readonly repository: CommentReportsAdminRepository,
    private readonly engagement: Pick<PostEngagementRepository, 'deleteComment'>
  ) {}

  private toRow(row: NonNullable<Row>): CommentReportRow {
    return {
      id: row.id,
      commentId: row.comment_id,
      postId: row.post_id,
      reporterId: row.reporter_id,
      reason: row.reason as CommentReportRow['reason'],
      status: row.status as CommentReportRow['status'],
      createdAt: row.created_at,
      snapshot: CommentReportSnapshotSchema.parse(row.snapshot),
    };
  }

  async list(status: CommentReportRow['status'] | null): Promise<CommentReportRow[]> {
    const rows = await this.repository.list(status, 100);
    return rows.map((row) => this.toRow(row));
  }

  async decide(id: string, status: 'reviewed' | 'dismissed'): Promise<CommentReportRow | null> {
    const updated = await this.repository.decide(id, status);
    return updated ? this.toRow(updated) : null;
  }

  /**
   * ADR-0217 decision 4: the one staff action is a removal carrying the report
   * id and the reason. The database checks the allowlist and the open report;
   * this read only turns a stale queue row into a clean 404.
   */
  async remove(id: string, actorId: string): Promise<CommentReportRow | null> {
    const report = await this.repository.get(id);
    if (!report || report.status !== 'open') return null;

    const removed = await this.engagement.deleteComment(report.comment_id, actorId, report.id);
    if (!removed) return null;

    const updated = await this.repository.get(id);
    return updated ? this.toRow(updated) : null;
  }
}
