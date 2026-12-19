SET @ddl = IF(EXISTS(SELECT 1 FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'Trip' AND column_name = 'recordBillLocation'),
  'SELECT 1', 'ALTER TABLE `Trip` ADD COLUMN `recordBillLocation` BOOLEAN NOT NULL DEFAULT true');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl = IF(EXISTS(SELECT 1 FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'Trip' AND column_name = 'startDate'),
  'SELECT 1', 'ALTER TABLE `Trip` ADD COLUMN `startDate` DATE NULL');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl = IF(EXISTS(SELECT 1 FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'BillOwed' AND column_name = 'shareAmount'),
  'SELECT 1', 'ALTER TABLE `BillOwed` ADD COLUMN `shareAmount` DOUBLE NOT NULL DEFAULT 0');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl = IF(EXISTS(SELECT 1 FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'BillOwed' AND column_name = 'isCustomShare'),
  'SELECT 1', 'ALTER TABLE `BillOwed` ADD COLUMN `isCustomShare` BOOLEAN NOT NULL DEFAULT false');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

ALTER TABLE `User` ADD COLUMN currencies JSON NULL, ADD COLUMN sessionVersion INT NOT NULL DEFAULT 0;
ALTER TABLE Trip ADD COLUMN revision INT NOT NULL DEFAULT 0, ADD COLUMN settlements JSON NULL;
ALTER TABLE Bill ADD COLUMN recordedRate JSON NULL, ADD COLUMN requestId VARCHAR(191) NULL,
  ADD COLUMN version INT NOT NULL DEFAULT 0, ADD UNIQUE INDEX Bill_requestId_key (requestId);
ALTER TABLE EmailVerification ADD COLUMN attempts INT NOT NULL DEFAULT 0;
ALTER TABLE UserCoeditHistory ADD COLUMN hidden BOOLEAN NOT NULL DEFAULT false;

INSERT IGNORE INTO UserCoeditHistory (id, ownerUserId, coeditorUserId, createdAt, updatedAt)
SELECT UUID(), trip.userId, history.userId, history.createdAt, history.updatedAt
FROM TripCollaboratorHistory history JOIN Trip trip ON history.tripId = trip.id
WHERE trip.isDeleted = false AND trip.userId <> history.userId;
