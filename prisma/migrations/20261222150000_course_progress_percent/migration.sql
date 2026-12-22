ALTER TABLE "course_progress"
  ADD COLUMN "progress_percent" INTEGER,
  ADD CONSTRAINT "course_progress_percent_range" CHECK (
    "progress_percent" IS NULL OR
    ("status" = 'IN_PROGRESS' AND "progress_percent" BETWEEN 1 AND 99)
  );
