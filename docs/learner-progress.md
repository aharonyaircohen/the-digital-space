# Learner progress

Lessons have a publication field. The migration keeps existing lessons published, and new lessons default to published. Draft lessons are hidden from learners and excluded from course readiness and completion calculations. A course with no published lessons shows 0% and remains incomplete.

Opening a document lesson or selecting a video lesson records a view after the page loads. The library resumes the latest viewed lesson that is still incomplete. Completion is explicit. Undo returns the lesson to in progress and keeps its view history.

Video lessons also store the learner's last playback position in seconds per learner and lesson. The player saves positions at most once every ten seconds while playing and flushes on pause, end, page hide, and when the tab becomes hidden. When a recording ends, the next lesson opens after a short cancel window. Document lessons are unchanged and do not store a playback position. Auto-marking a lesson watched at 90% is not enabled.

Admin course records show each enrolled learner’s progress and provide a UTF-8 BOM CSV export. Learner records show progress by enrolled course. The calculation uses current published lessons, so publishing or withdrawing lessons can change a percentage.

Apply the migration before starting the app. Lesson and course completion events are stored with `processedAt` unset. The outbox stores at most one event per learner and lesson under `lesson_completed:{userId}:{lessonId}` and at most one per learner and course under `course_completed:{userId}:{courseId}`. Undo and re-completion still change progress. Newly published lessons can earn their own first completion event. Neither action repeats a course event. Keep processed rows to preserve the once-ever guarantee. Events are recorded in the same transaction as the progress update. The outbox tracks delivery attempts and the last error. No delivery worker is enabled.
