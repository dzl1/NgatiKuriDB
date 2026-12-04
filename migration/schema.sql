-- Harbour schema: beneficiary (user) data migrated from BMSData.accdb.
-- Column names match the Access tables so the existing views keep working.

IF OBJECT_ID('dbo.AuditLog') IS NULL
CREATE TABLE dbo.AuditLog (
  AuditID      bigint IDENTITY PRIMARY KEY,
  ChangedAt    datetime2(0) NOT NULL DEFAULT SYSUTCDATETIME(),
  ChangedBy    nvarchar(256) NOT NULL,
  Action       nvarchar(20)  NOT NULL,            -- INSERT / UPDATE / DELETE / MIGRATE
  TableName    nvarchar(64)  NOT NULL,
  RecordID     nvarchar(64)  NULL,
  Before       nvarchar(max) NULL,                -- JSON
  After        nvarchar(max) NULL                 -- JSON
);

IF OBJECT_ID('dbo.ApplicantStatus') IS NULL
CREATE TABLE dbo.ApplicantStatus (
  ApplicantStatusID int PRIMARY KEY,
  ApplicantStatus   nvarchar(100) NULL,
  StatusType        nvarchar(2)   NULL
);

IF OBJECT_ID('dbo.Hapu') IS NULL
CREATE TABLE dbo.Hapu (
  HapuID   int PRIMARY KEY,
  HapuName nvarchar(100) NULL
);

-- Staff names only (no passwords or signatures), so "added by" fields stay readable.
IF OBJECT_ID('dbo.Staff') IS NULL
CREATE TABLE dbo.Staff (
  StaffID      int PRIMARY KEY,
  StaffName    nvarchar(100) NULL,
  EmailAddress nvarchar(200) NULL,
  Inactive     bit NOT NULL DEFAULT 0
);

IF OBJECT_ID('dbo.Applicants') IS NULL
CREATE TABLE dbo.Applicants (
  ApplicantID                int PRIMARY KEY,
  LastName                   nvarchar(100) NULL,
  FirstName                  nvarchar(100) NULL,
  MiddleNames                nvarchar(120) NULL,
  DOB                        date NULL,
  Gender                     nvarchar(2) NULL,
  Address0                   nvarchar(100) NULL,
  Address1                   nvarchar(100) NULL,
  Address2                   nvarchar(100) NULL,
  Address3                   nvarchar(100) NULL,
  PhoneNumber                nvarchar(40) NULL,
  Mobile                     nvarchar(40) NULL,
  FaxNumber                  nvarchar(40) NULL,
  Email                      nvarchar(200) NULL,
  ApplicantStatusID          int NULL,
  Inactive                   bit NOT NULL DEFAULT 0,
  SetInactiveBy              int NULL,
  SetInactiveDate            datetime2(0) NULL,
  SetInactiveReasonID        int NULL,
  FollowupDateTime           datetime2(0) NULL,
  FollowupDate               date NULL,
  FollowupTime               nvarchar(30) NULL,
  Notes                      nvarchar(max) NULL,
  NoteAddedDate              datetime2(0) NULL,
  NoteAddedBy                int NULL,
  AddressLocked              bit NOT NULL DEFAULT 0,
  AddressLockedToApplicantID int NULL,
  ApprovedDate               datetime2(0) NULL,
  RejectedDate               datetime2(0) NULL,
  HapuID                     int NULL,
  Constituancy               nvarchar(2) NULL,
  Deceased                   bit NOT NULL DEFAULT 0,
  DeceasedDate               date NULL,
  UpdatedAt                  datetime2(0) NULL,
  UpdatedBy                  nvarchar(256) NULL,
  RowVer                     rowversion
);

IF OBJECT_ID('dbo.ApplicantRelationships') IS NULL
CREATE TABLE dbo.ApplicantRelationships (
  ApplicantRelationshipAutoID int PRIMARY KEY,
  ApplicantRelationshipID     int NULL,
  ParentApplicantID           int NOT NULL REFERENCES dbo.Applicants(ApplicantID),
  ChildApplicantID            int NOT NULL REFERENCES dbo.Applicants(ApplicantID),
  RelationshipType            nvarchar(20) NULL,
  CreatedDate                 datetime2(0) NULL,
  CreatedBy                   int NULL,
  Inactive                    bit NOT NULL DEFAULT 0,
  SetInactiveBy               int NULL,
  SetInactiveDate             datetime2(0) NULL,
  SetInactiveReasonID         int NULL
);

IF OBJECT_ID('dbo.Attachments') IS NULL
CREATE TABLE dbo.Attachments (
  AttachmentID            int PRIMARY KEY,
  ApplicantID             int NOT NULL REFERENCES dbo.Applicants(ApplicantID),
  ProjectID               int NULL,
  AttachmentAddress       nvarchar(max) NULL,     -- original file path; files themselves are not migrated
  AttachmentDescription   nvarchar(100) NULL,
  Added                   datetime2(0) NULL,
  AddedBy                 int NULL,
  ApprovedApplicationForm bit NOT NULL DEFAULT 0,
  WordMergeDoc            bit NOT NULL DEFAULT 0,
  FundApplicationID       int NULL
);

IF OBJECT_ID('dbo.Notes') IS NULL
CREATE TABLE dbo.Notes (
  NoteID            int IDENTITY PRIMARY KEY,
  ApplicantID       int NOT NULL REFERENCES dbo.Applicants(ApplicantID),
  AllNotes          nvarchar(max) NULL,
  FundApplicationID int NULL
);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Applicants_Name')
  CREATE INDEX IX_Applicants_Name ON dbo.Applicants (LastName, FirstName);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Rel_Parent')
  CREATE INDEX IX_Rel_Parent ON dbo.ApplicantRelationships (ParentApplicantID);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Rel_Child')
  CREATE INDEX IX_Rel_Child ON dbo.ApplicantRelationships (ChildApplicantID);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Attachments_Applicant')
  CREATE INDEX IX_Attachments_Applicant ON dbo.Attachments (ApplicantID);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Notes_Applicant')
  CREATE INDEX IX_Notes_Applicant ON dbo.Notes (ApplicantID);

-- Archive (soft delete): archived people are hidden in the app and can be restored by an Admin.
IF COL_LENGTH('dbo.Applicants', 'DeletedAt') IS NULL
  ALTER TABLE dbo.Applicants ADD DeletedAt datetime2(0) NULL, DeletedBy nvarchar(256) NULL;

-- Files uploaded in Harbour (stored in Azure Blob Storage; BlobName is the object's name in the person-files container).
IF OBJECT_ID('dbo.Files') IS NULL
CREATE TABLE dbo.Files (
  FileID       int IDENTITY PRIMARY KEY,
  ApplicantID  int NOT NULL REFERENCES dbo.Applicants(ApplicantID),
  BlobName     nvarchar(200) NOT NULL UNIQUE,
  FileName     nvarchar(255) NOT NULL,
  ContentType  nvarchar(100) NOT NULL,
  SizeBytes    bigint NOT NULL,
  Description  nvarchar(200) NULL,
  UploadedAt   datetime2(0) NOT NULL DEFAULT SYSUTCDATETIME(),
  UploadedBy   nvarchar(200) NOT NULL,
  DeletedAt    datetime2(0) NULL,
  DeletedBy    nvarchar(200) NULL
);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Files_Applicant')
  CREATE INDEX IX_Files_Applicant ON dbo.Files (ApplicantID) WHERE DeletedAt IS NULL;
