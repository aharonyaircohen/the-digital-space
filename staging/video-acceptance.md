# Video course preview

In Payload Admin, create a course and choose **סרטוני YouTube** for **סוג קורס**.
Create lessons under that course with a title, an order number, and a YouTube video
link. Use 10, 20, 30 to leave room for insertion. Publish the course and enroll the
learner; the video page uses the existing publication and enrollment gates.
Video IDs are extracted from YouTube links and are not checked by remote requests
at edit time. Choose videos that allow YouTube embedding.

The Render bootstrap creates a separate published synthetic video course and
enrolls the same demo viewer; old text/PDF course and media fixtures remain.
The data migration defaults existing rows to document format and adds a nullable
video URL. Do not run a destructive down migration after creating video content;
treat any database downgrade as a separate backed-up operation.

## Accept the deployed preview

- Confirm the deployment revision, migration, startup and health.
- In Payload Admin, create a synthetic video lesson without text or an attachment
  and confirm the preview viewer can see it in numeric order.
- On the published video course at 360px and desktop, confirm Hebrew RTL, learner
  selects lessons without leaving the page, a single YouTube player loads only
  after activation, and reload remembers selection for that user/course.
- Confirm actual playback in the browser for all three fixtures (not just the iframe);
  the first two are documented by YouTube; the third is Blender’s public Big Buck Bunny.
- Confirm guest and non-enrolled learners do not see the video course or lesson
  data; confirm the enrolled viewer can still open the old document course and PDF.
