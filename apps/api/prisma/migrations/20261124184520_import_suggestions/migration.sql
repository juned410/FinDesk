BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[ImportRow] ADD [duplicateOfTxnId] INT,
[paymentMode] VARCHAR(12),
[ruleId] INT,
[suggestedKind] VARCHAR(20),
[suggestedToAccountId] INT;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
