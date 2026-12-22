ALTER TABLE "course_progress" ADD COLUMN "is_legacy" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "enrollments" ADD COLUMN "pilot_meetings" INTEGER
  CHECK ("pilot_meetings" BETWEEN 0 AND 3);
