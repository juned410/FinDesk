BEGIN TRY

BEGIN TRAN;

-- CreateTable
CREATE TABLE [dbo].[User] (
    [id] INT NOT NULL IDENTITY(1,1),
    [email] NVARCHAR(320) NOT NULL,
    [displayName] NVARCHAR(100) NOT NULL,
    [passwordHash] NVARCHAR(255) NOT NULL,
    [totpSecretEnc] NVARCHAR(512),
    [totpEnabled] BIT NOT NULL CONSTRAINT [User_totpEnabled_df] DEFAULT 0,
    [failedLoginCount] INT NOT NULL CONSTRAINT [User_failedLoginCount_df] DEFAULT 0,
    [lockedUntil] DATETIME2,
    [language] VARCHAR(10) NOT NULL CONSTRAINT [User_language_df] DEFAULT 'en',
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [User_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [User_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [User_email_key] UNIQUE NONCLUSTERED ([email])
);

-- CreateTable
CREATE TABLE [dbo].[Session] (
    [id] VARCHAR(64) NOT NULL,
    [userId] INT NOT NULL,
    [twoFactorVerified] BIT NOT NULL CONSTRAINT [Session_twoFactorVerified_df] DEFAULT 0,
    [ip] VARCHAR(45),
    [userAgent] NVARCHAR(400),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Session_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [lastSeenAt] DATETIME2 NOT NULL CONSTRAINT [Session_lastSeenAt_df] DEFAULT CURRENT_TIMESTAMP,
    [expiresAt] DATETIME2 NOT NULL,
    [revokedAt] DATETIME2,
    CONSTRAINT [Session_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[AuditLog] (
    [id] INT NOT NULL IDENTITY(1,1),
    [userId] INT,
    [action] VARCHAR(40) NOT NULL,
    [entity] VARCHAR(60) NOT NULL,
    [entityId] VARCHAR(60),
    [before] NVARCHAR(max),
    [after] NVARCHAR(max),
    [ip] VARCHAR(45),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [AuditLog_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [AuditLog_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[AppSetting] (
    [userId] INT NOT NULL,
    [key] VARCHAR(100) NOT NULL,
    [value] NVARCHAR(max) NOT NULL,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [AppSetting_pkey] PRIMARY KEY CLUSTERED ([userId],[key])
);

-- CreateTable
CREATE TABLE [dbo].[LedgerAccount] (
    [id] INT NOT NULL IDENTITY(1,1),
    [userId] INT NOT NULL,
    [code] VARCHAR(20) NOT NULL,
    [name] NVARCHAR(150) NOT NULL,
    [type] VARCHAR(10) NOT NULL,
    [scope] VARCHAR(10) NOT NULL,
    [parentId] INT,
    [isSystem] BIT NOT NULL CONSTRAINT [LedgerAccount_isSystem_df] DEFAULT 0,
    [isActive] BIT NOT NULL CONSTRAINT [LedgerAccount_isActive_df] DEFAULT 1,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [LedgerAccount_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [LedgerAccount_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [LedgerAccount_userId_code_key] UNIQUE NONCLUSTERED ([userId],[code])
);

-- CreateTable
CREATE TABLE [dbo].[JournalEntry] (
    [id] INT NOT NULL IDENTITY(1,1),
    [userId] INT NOT NULL,
    [entryDate] DATE NOT NULL,
    [narration] NVARCHAR(500) NOT NULL,
    [source] VARCHAR(30) NOT NULL,
    [sourceId] VARCHAR(60),
    [status] VARCHAR(10) NOT NULL CONSTRAINT [JournalEntry_status_df] DEFAULT 'POSTED',
    [reversalOfId] INT,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [JournalEntry_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [JournalEntry_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[JournalLine] (
    [id] INT NOT NULL IDENTITY(1,1),
    [entryId] INT NOT NULL,
    [ledgerAccountId] INT NOT NULL,
    [debit] DECIMAL(18,2) NOT NULL CONSTRAINT [JournalLine_debit_df] DEFAULT 0,
    [credit] DECIMAL(18,2) NOT NULL CONSTRAINT [JournalLine_credit_df] DEFAULT 0,
    [scope] VARCHAR(10) NOT NULL,
    [categoryId] INT,
    [memo] NVARCHAR(300),
    CONSTRAINT [JournalLine_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[FinancialAccount] (
    [id] INT NOT NULL IDENTITY(1,1),
    [userId] INT NOT NULL,
    [kind] VARCHAR(20) NOT NULL,
    [name] NVARCHAR(100) NOT NULL,
    [institution] NVARCHAR(100),
    [last4] VARCHAR(4),
    [ifsc] VARCHAR(11),
    [scope] VARCHAR(10) NOT NULL,
    [currency] CHAR(3) NOT NULL CONSTRAINT [FinancialAccount_currency_df] DEFAULT 'INR',
    [openingBalance] DECIMAL(18,2) NOT NULL CONSTRAINT [FinancialAccount_openingBalance_df] DEFAULT 0,
    [openingDate] DATE NOT NULL,
    [ledgerAccountId] INT NOT NULL,
    [isActive] BIT NOT NULL CONSTRAINT [FinancialAccount_isActive_df] DEFAULT 1,
    [notes] NVARCHAR(500),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [FinancialAccount_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [FinancialAccount_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [FinancialAccount_ledgerAccountId_key] UNIQUE NONCLUSTERED ([ledgerAccountId])
);

-- CreateTable
CREATE TABLE [dbo].[Category] (
    [id] INT NOT NULL IDENTITY(1,1),
    [userId] INT NOT NULL,
    [name] NVARCHAR(100) NOT NULL,
    [kind] VARCHAR(10) NOT NULL,
    [scope] VARCHAR(10) NOT NULL,
    [parentId] INT,
    [ledgerAccountId] INT NOT NULL,
    [icon] VARCHAR(50),
    [color] VARCHAR(20),
    [isSystem] BIT NOT NULL CONSTRAINT [Category_isSystem_df] DEFAULT 0,
    [isActive] BIT NOT NULL CONSTRAINT [Category_isActive_df] DEFAULT 1,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Category_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [Category_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Category_userId_kind_parentId_name_key] UNIQUE NONCLUSTERED ([userId],[kind],[parentId],[name])
);

-- CreateTable
CREATE TABLE [dbo].[CategoryRule] (
    [id] INT NOT NULL IDENTITY(1,1),
    [userId] INT NOT NULL,
    [name] NVARCHAR(100),
    [matchField] VARCHAR(20) NOT NULL CONSTRAINT [CategoryRule_matchField_df] DEFAULT 'DESCRIPTION',
    [matchType] VARCHAR(20) NOT NULL CONSTRAINT [CategoryRule_matchType_df] DEFAULT 'CONTAINS',
    [pattern] NVARCHAR(200) NOT NULL,
    [direction] VARCHAR(3),
    [amountMin] DECIMAL(18,2),
    [amountMax] DECIMAL(18,2),
    [categoryId] INT NOT NULL,
    [scope] VARCHAR(10) NOT NULL,
    [priority] INT NOT NULL CONSTRAINT [CategoryRule_priority_df] DEFAULT 100,
    [hitCount] INT NOT NULL CONSTRAINT [CategoryRule_hitCount_df] DEFAULT 0,
    [isActive] BIT NOT NULL CONSTRAINT [CategoryRule_isActive_df] DEFAULT 1,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [CategoryRule_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [CategoryRule_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Txn] (
    [id] INT NOT NULL IDENTITY(1,1),
    [userId] INT NOT NULL,
    [txnDate] DATE NOT NULL,
    [kind] VARCHAR(20) NOT NULL,
    [direction] VARCHAR(3) NOT NULL,
    [amount] DECIMAL(18,2) NOT NULL,
    [financialAccountId] INT NOT NULL,
    [toFinancialAccountId] INT,
    [categoryId] INT,
    [scope] VARCHAR(10) NOT NULL,
    [paymentMode] VARCHAR(12),
    [counterparty] NVARCHAR(150),
    [description] NVARCHAR(500) NOT NULL,
    [reference] NVARCHAR(100),
    [notes] NVARCHAR(1000),
    [status] VARCHAR(10) NOT NULL CONSTRAINT [Txn_status_df] DEFAULT 'ACTIVE',
    [journalEntryId] INT,
    [importBatchId] INT,
    [dedupeHash] VARCHAR(64),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Txn_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [Txn_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[TxnSplit] (
    [id] INT NOT NULL IDENTITY(1,1),
    [txnId] INT NOT NULL,
    [scope] VARCHAR(10) NOT NULL,
    [categoryId] INT NOT NULL,
    [amount] DECIMAL(18,2) NOT NULL,
    [memo] NVARCHAR(300),
    CONSTRAINT [TxnSplit_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[ImportProfile] (
    [id] INT NOT NULL IDENTITY(1,1),
    [userId] INT NOT NULL,
    [name] NVARCHAR(100) NOT NULL,
    [institution] NVARCHAR(100),
    [headerRow] INT NOT NULL CONSTRAINT [ImportProfile_headerRow_df] DEFAULT 1,
    [dateColumn] NVARCHAR(100) NOT NULL,
    [dateFormat] VARCHAR(30) NOT NULL,
    [descriptionColumn] NVARCHAR(100) NOT NULL,
    [amountMode] VARCHAR(20) NOT NULL,
    [debitColumn] NVARCHAR(100),
    [creditColumn] NVARCHAR(100),
    [amountColumn] NVARCHAR(100),
    [typeColumn] NVARCHAR(100),
    [balanceColumn] NVARCHAR(100),
    [referenceColumn] NVARCHAR(100),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [ImportProfile_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [ImportProfile_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[ImportBatch] (
    [id] INT NOT NULL IDENTITY(1,1),
    [userId] INT NOT NULL,
    [financialAccountId] INT NOT NULL,
    [profileId] INT,
    [fileName] NVARCHAR(260) NOT NULL,
    [fileHash] VARCHAR(64) NOT NULL,
    [status] VARCHAR(12) NOT NULL CONSTRAINT [ImportBatch_status_df] DEFAULT 'PREVIEW',
    [rowCount] INT NOT NULL CONSTRAINT [ImportBatch_rowCount_df] DEFAULT 0,
    [newCount] INT NOT NULL CONSTRAINT [ImportBatch_newCount_df] DEFAULT 0,
    [duplicateCount] INT NOT NULL CONSTRAINT [ImportBatch_duplicateCount_df] DEFAULT 0,
    [errorCount] INT NOT NULL CONSTRAINT [ImportBatch_errorCount_df] DEFAULT 0,
    [importedCount] INT NOT NULL CONSTRAINT [ImportBatch_importedCount_df] DEFAULT 0,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [ImportBatch_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [committedAt] DATETIME2,
    CONSTRAINT [ImportBatch_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[ImportRow] (
    [id] INT NOT NULL IDENTITY(1,1),
    [batchId] INT NOT NULL,
    [rowNumber] INT NOT NULL,
    [rawJson] NVARCHAR(max) NOT NULL,
    [txnDate] DATE,
    [description] NVARCHAR(500),
    [direction] VARCHAR(3),
    [amount] DECIMAL(18,2),
    [balance] DECIMAL(18,2),
    [reference] NVARCHAR(100),
    [dedupeHash] VARCHAR(64),
    [status] VARCHAR(12) NOT NULL,
    [error] NVARCHAR(500),
    [suggestedCategoryId] INT,
    [suggestedScope] VARCHAR(10),
    [txnId] INT,
    CONSTRAINT [ImportRow_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Budget] (
    [id] INT NOT NULL IDENTITY(1,1),
    [userId] INT NOT NULL,
    [month] DATE NOT NULL,
    [categoryId] INT NOT NULL,
    [scope] VARCHAR(10) NOT NULL,
    [amount] DECIMAL(18,2) NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Budget_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [Budget_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Budget_userId_month_categoryId_scope_key] UNIQUE NONCLUSTERED ([userId],[month],[categoryId],[scope])
);

-- CreateTable
CREATE TABLE [dbo].[RecurringPayment] (
    [id] INT NOT NULL IDENTITY(1,1),
    [userId] INT NOT NULL,
    [name] NVARCHAR(100) NOT NULL,
    [kind] VARCHAR(20) NOT NULL,
    [amount] DECIMAL(18,2) NOT NULL,
    [frequency] VARCHAR(12) NOT NULL,
    [nextDueDate] DATE NOT NULL,
    [endDate] DATE,
    [financialAccountId] INT,
    [categoryId] INT,
    [scope] VARCHAR(10) NOT NULL,
    [loanId] INT,
    [remindDaysBefore] INT NOT NULL CONSTRAINT [RecurringPayment_remindDaysBefore_df] DEFAULT 3,
    [isActive] BIT NOT NULL CONSTRAINT [RecurringPayment_isActive_df] DEFAULT 1,
    [notes] NVARCHAR(500),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [RecurringPayment_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [RecurringPayment_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Goal] (
    [id] INT NOT NULL IDENTITY(1,1),
    [userId] INT NOT NULL,
    [name] NVARCHAR(100) NOT NULL,
    [kind] VARCHAR(20) NOT NULL,
    [targetAmount] DECIMAL(18,2) NOT NULL,
    [targetDate] DATE,
    [manualSavedAmount] DECIMAL(18,2),
    [linkedFinancialAccountId] INT,
    [priority] INT NOT NULL CONSTRAINT [Goal_priority_df] DEFAULT 3,
    [status] VARCHAR(12) NOT NULL CONSTRAINT [Goal_status_df] DEFAULT 'ACTIVE',
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Goal_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [Goal_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Loan] (
    [id] INT NOT NULL IDENTITY(1,1),
    [userId] INT NOT NULL,
    [lender] NVARCHAR(100) NOT NULL,
    [loanType] VARCHAR(20) NOT NULL,
    [scope] VARCHAR(10) NOT NULL,
    [accountLast4] VARCHAR(4),
    [principal] DECIMAL(18,2) NOT NULL,
    [annualRatePct] DECIMAL(7,4) NOT NULL,
    [rateType] VARCHAR(10) NOT NULL,
    [tenureMonths] INT NOT NULL,
    [emiAmount] DECIMAL(18,2) NOT NULL,
    [disbursedOn] DATE NOT NULL,
    [firstEmiDate] DATE NOT NULL,
    [trackingFrom] DATE NOT NULL,
    [openingOutstanding] DECIMAL(18,2) NOT NULL,
    [processingFee] DECIMAL(18,2) NOT NULL CONSTRAINT [Loan_processingFee_df] DEFAULT 0,
    [insuranceCost] DECIMAL(18,2) NOT NULL CONSTRAINT [Loan_insuranceCost_df] DEFAULT 0,
    [foreclosureChargePct] DECIMAL(7,4) NOT NULL CONSTRAINT [Loan_foreclosureChargePct_df] DEFAULT 0,
    [ledgerAccountId] INT NOT NULL,
    [repaymentAccountId] INT,
    [status] VARCHAR(10) NOT NULL CONSTRAINT [Loan_status_df] DEFAULT 'ACTIVE',
    [closedOn] DATE,
    [notes] NVARCHAR(1000),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Loan_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [Loan_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Loan_ledgerAccountId_key] UNIQUE NONCLUSTERED ([ledgerAccountId])
);

-- CreateTable
CREATE TABLE [dbo].[LoanRateChange] (
    [id] INT NOT NULL IDENTITY(1,1),
    [loanId] INT NOT NULL,
    [effectiveDate] DATE NOT NULL,
    [annualRatePct] DECIMAL(7,4) NOT NULL,
    [newEmiAmount] DECIMAL(18,2),
    [newTenureMonths] INT,
    [note] NVARCHAR(300),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [LoanRateChange_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [LoanRateChange_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[LoanPayment] (
    [id] INT NOT NULL IDENTITY(1,1),
    [loanId] INT NOT NULL,
    [paidOn] DATE NOT NULL,
    [kind] VARCHAR(12) NOT NULL,
    [amount] DECIMAL(18,2) NOT NULL,
    [principalPart] DECIMAL(18,2) NOT NULL,
    [interestPart] DECIMAL(18,2) NOT NULL,
    [chargesPart] DECIMAL(18,2) NOT NULL CONSTRAINT [LoanPayment_chargesPart_df] DEFAULT 0,
    [txnId] INT,
    [notes] NVARCHAR(300),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [LoanPayment_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [LoanPayment_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[LoanScenario] (
    [id] INT NOT NULL IDENTITY(1,1),
    [loanId] INT NOT NULL,
    [name] NVARCHAR(100) NOT NULL,
    [inputJson] NVARCHAR(max) NOT NULL,
    [resultSummaryJson] NVARCHAR(max) NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [LoanScenario_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [LoanScenario_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Session_userId_idx] ON [dbo].[Session]([userId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [AuditLog_userId_createdAt_idx] ON [dbo].[AuditLog]([userId], [createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [AuditLog_entity_entityId_idx] ON [dbo].[AuditLog]([entity], [entityId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [JournalEntry_userId_entryDate_idx] ON [dbo].[JournalEntry]([userId], [entryDate]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [JournalEntry_source_sourceId_idx] ON [dbo].[JournalEntry]([source], [sourceId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [JournalLine_entryId_idx] ON [dbo].[JournalLine]([entryId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [JournalLine_ledgerAccountId_idx] ON [dbo].[JournalLine]([ledgerAccountId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [JournalLine_categoryId_idx] ON [dbo].[JournalLine]([categoryId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [FinancialAccount_userId_idx] ON [dbo].[FinancialAccount]([userId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [CategoryRule_userId_isActive_priority_idx] ON [dbo].[CategoryRule]([userId], [isActive], [priority]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Txn_userId_txnDate_idx] ON [dbo].[Txn]([userId], [txnDate]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Txn_financialAccountId_txnDate_idx] ON [dbo].[Txn]([financialAccountId], [txnDate]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Txn_financialAccountId_dedupeHash_idx] ON [dbo].[Txn]([financialAccountId], [dedupeHash]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [TxnSplit_txnId_idx] ON [dbo].[TxnSplit]([txnId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [ImportBatch_userId_createdAt_idx] ON [dbo].[ImportBatch]([userId], [createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [ImportRow_batchId_idx] ON [dbo].[ImportRow]([batchId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [RecurringPayment_userId_nextDueDate_idx] ON [dbo].[RecurringPayment]([userId], [nextDueDate]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Goal_userId_idx] ON [dbo].[Goal]([userId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Loan_userId_idx] ON [dbo].[Loan]([userId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [LoanRateChange_loanId_effectiveDate_idx] ON [dbo].[LoanRateChange]([loanId], [effectiveDate]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [LoanPayment_loanId_paidOn_idx] ON [dbo].[LoanPayment]([loanId], [paidOn]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [LoanScenario_loanId_idx] ON [dbo].[LoanScenario]([loanId]);

-- AddForeignKey
ALTER TABLE [dbo].[Session] ADD CONSTRAINT [Session_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[AuditLog] ADD CONSTRAINT [AuditLog_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[AppSetting] ADD CONSTRAINT [AppSetting_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[LedgerAccount] ADD CONSTRAINT [LedgerAccount_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[LedgerAccount] ADD CONSTRAINT [LedgerAccount_parentId_fkey] FOREIGN KEY ([parentId]) REFERENCES [dbo].[LedgerAccount]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[JournalEntry] ADD CONSTRAINT [JournalEntry_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[JournalEntry] ADD CONSTRAINT [JournalEntry_reversalOfId_fkey] FOREIGN KEY ([reversalOfId]) REFERENCES [dbo].[JournalEntry]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[JournalLine] ADD CONSTRAINT [JournalLine_entryId_fkey] FOREIGN KEY ([entryId]) REFERENCES [dbo].[JournalEntry]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[JournalLine] ADD CONSTRAINT [JournalLine_ledgerAccountId_fkey] FOREIGN KEY ([ledgerAccountId]) REFERENCES [dbo].[LedgerAccount]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[JournalLine] ADD CONSTRAINT [JournalLine_categoryId_fkey] FOREIGN KEY ([categoryId]) REFERENCES [dbo].[Category]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[FinancialAccount] ADD CONSTRAINT [FinancialAccount_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[FinancialAccount] ADD CONSTRAINT [FinancialAccount_ledgerAccountId_fkey] FOREIGN KEY ([ledgerAccountId]) REFERENCES [dbo].[LedgerAccount]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Category] ADD CONSTRAINT [Category_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Category] ADD CONSTRAINT [Category_parentId_fkey] FOREIGN KEY ([parentId]) REFERENCES [dbo].[Category]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Category] ADD CONSTRAINT [Category_ledgerAccountId_fkey] FOREIGN KEY ([ledgerAccountId]) REFERENCES [dbo].[LedgerAccount]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[CategoryRule] ADD CONSTRAINT [CategoryRule_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[CategoryRule] ADD CONSTRAINT [CategoryRule_categoryId_fkey] FOREIGN KEY ([categoryId]) REFERENCES [dbo].[Category]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Txn] ADD CONSTRAINT [Txn_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Txn] ADD CONSTRAINT [Txn_financialAccountId_fkey] FOREIGN KEY ([financialAccountId]) REFERENCES [dbo].[FinancialAccount]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Txn] ADD CONSTRAINT [Txn_toFinancialAccountId_fkey] FOREIGN KEY ([toFinancialAccountId]) REFERENCES [dbo].[FinancialAccount]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Txn] ADD CONSTRAINT [Txn_categoryId_fkey] FOREIGN KEY ([categoryId]) REFERENCES [dbo].[Category]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Txn] ADD CONSTRAINT [Txn_journalEntryId_fkey] FOREIGN KEY ([journalEntryId]) REFERENCES [dbo].[JournalEntry]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Txn] ADD CONSTRAINT [Txn_importBatchId_fkey] FOREIGN KEY ([importBatchId]) REFERENCES [dbo].[ImportBatch]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TxnSplit] ADD CONSTRAINT [TxnSplit_txnId_fkey] FOREIGN KEY ([txnId]) REFERENCES [dbo].[Txn]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TxnSplit] ADD CONSTRAINT [TxnSplit_categoryId_fkey] FOREIGN KEY ([categoryId]) REFERENCES [dbo].[Category]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[ImportProfile] ADD CONSTRAINT [ImportProfile_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[ImportBatch] ADD CONSTRAINT [ImportBatch_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[ImportBatch] ADD CONSTRAINT [ImportBatch_financialAccountId_fkey] FOREIGN KEY ([financialAccountId]) REFERENCES [dbo].[FinancialAccount]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[ImportBatch] ADD CONSTRAINT [ImportBatch_profileId_fkey] FOREIGN KEY ([profileId]) REFERENCES [dbo].[ImportProfile]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[ImportRow] ADD CONSTRAINT [ImportRow_batchId_fkey] FOREIGN KEY ([batchId]) REFERENCES [dbo].[ImportBatch]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[ImportRow] ADD CONSTRAINT [ImportRow_suggestedCategoryId_fkey] FOREIGN KEY ([suggestedCategoryId]) REFERENCES [dbo].[Category]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[ImportRow] ADD CONSTRAINT [ImportRow_txnId_fkey] FOREIGN KEY ([txnId]) REFERENCES [dbo].[Txn]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Budget] ADD CONSTRAINT [Budget_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Budget] ADD CONSTRAINT [Budget_categoryId_fkey] FOREIGN KEY ([categoryId]) REFERENCES [dbo].[Category]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[RecurringPayment] ADD CONSTRAINT [RecurringPayment_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[RecurringPayment] ADD CONSTRAINT [RecurringPayment_financialAccountId_fkey] FOREIGN KEY ([financialAccountId]) REFERENCES [dbo].[FinancialAccount]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[RecurringPayment] ADD CONSTRAINT [RecurringPayment_categoryId_fkey] FOREIGN KEY ([categoryId]) REFERENCES [dbo].[Category]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[RecurringPayment] ADD CONSTRAINT [RecurringPayment_loanId_fkey] FOREIGN KEY ([loanId]) REFERENCES [dbo].[Loan]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Goal] ADD CONSTRAINT [Goal_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Goal] ADD CONSTRAINT [Goal_linkedFinancialAccountId_fkey] FOREIGN KEY ([linkedFinancialAccountId]) REFERENCES [dbo].[FinancialAccount]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Loan] ADD CONSTRAINT [Loan_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Loan] ADD CONSTRAINT [Loan_ledgerAccountId_fkey] FOREIGN KEY ([ledgerAccountId]) REFERENCES [dbo].[LedgerAccount]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Loan] ADD CONSTRAINT [Loan_repaymentAccountId_fkey] FOREIGN KEY ([repaymentAccountId]) REFERENCES [dbo].[FinancialAccount]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[LoanRateChange] ADD CONSTRAINT [LoanRateChange_loanId_fkey] FOREIGN KEY ([loanId]) REFERENCES [dbo].[Loan]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[LoanPayment] ADD CONSTRAINT [LoanPayment_loanId_fkey] FOREIGN KEY ([loanId]) REFERENCES [dbo].[Loan]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[LoanPayment] ADD CONSTRAINT [LoanPayment_txnId_fkey] FOREIGN KEY ([txnId]) REFERENCES [dbo].[Txn]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[LoanScenario] ADD CONSTRAINT [LoanScenario_loanId_fkey] FOREIGN KEY ([loanId]) REFERENCES [dbo].[Loan]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
