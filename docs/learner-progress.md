# Learner progress

Lessons have a publication field. The migration keeps existing lessons published, and new lessons default to published. Draft lessons are hidden from learners and excluded from course readiness and completion calculations. A course with no published lessons shows 0% and remains incomplete.

Opening a document lesson or selecting a video lesson records a view after the page loads. The library resumes the latest viewed lesson that is still incomplete. Completion is explicit. Undo returns the lesson to in progress and keeps its view history.

Admin course records show each enrolled learner’s progress and provide a UTF-8 BOM CSV export. Learner records show progress by enrolled course. The calculation uses current published lessons, so publishing or withdrawing lessons can change a percentage.

Apply the migration before starting the app. Lesson and course completion events are stored with `processedAt` unset. A duplicate completion request emits no new event. Undo followed by a fresh completion is a new transition and can emit new events. Events are recorded in the same transaction as the progress update. No delivery worker is enabled.
