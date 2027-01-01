package com.hivemem.embedding;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

class EmbeddingBackfillServiceTest {

    /** Uploads and fact writes store rows without a vector too, not only the consumption folder. */
    @Test
    void existsWithoutTheConsumptionFolder() {
        ApplicationContextRunner runner = new ApplicationContextRunner()
                .withBean(EmbeddingBackfillRepository.class, () -> mock(EmbeddingBackfillRepository.class))
                .withBean(EmbeddingClient.class, () -> mock(EmbeddingClient.class))
                .withBean(EmbeddingMigrationService.class, () -> mock(EmbeddingMigrationService.class))
                .withUserConfiguration(EmbeddingBackfillService.class);

        runner.run(context -> assertThat(context).hasSingleBean(EmbeddingBackfillService.class));
        runner.withPropertyValues("hivemem.consumption.enabled=false")
                .run(context -> assertThat(context).hasSingleBean(EmbeddingBackfillService.class));
    }

    @Test
    void backfillsMissingEmbeddings() {
        EmbeddingBackfillRepository repo = mock(EmbeddingBackfillRepository.class);
        EmbeddingClient client = mock(EmbeddingClient.class);
        EmbeddingMigrationService migrationService = mock(EmbeddingMigrationService.class);
        UUID id = UUID.randomUUID();

        when(migrationService.isReencodingActive()).thenReturn(false);
        when(client.maxChars()).thenReturn(8000);
        when(repo.findCellsMissingEmbedding(8000, 50)).thenReturn(List.of(id));
        when(repo.findSnapshot(id)).thenReturn(Optional.of(new EmbeddingBackfillRepository.Snapshot("text", null)));
        when(client.encodeForCell("text", null)).thenReturn(List.of(0.1f, 0.2f));

        EmbeddingBackfillService service = new EmbeddingBackfillService(repo, client, migrationService, 50);
        service.run(null); // marks startup complete, mirroring the ordering guarantee it relies on
        service.backfill();

        verify(repo).setEmbedding(eq(id), any(Float[].class));
    }

    @Test
    void stopsOnEmbeddingUnavailable() {
        EmbeddingBackfillRepository repo = mock(EmbeddingBackfillRepository.class);
        EmbeddingClient client = mock(EmbeddingClient.class);
        EmbeddingMigrationService migrationService = mock(EmbeddingMigrationService.class);
        UUID id = UUID.randomUUID();

        when(migrationService.isReencodingActive()).thenReturn(false);
        when(client.maxChars()).thenReturn(8000);
        when(repo.findCellsMissingEmbedding(8000, 50)).thenReturn(List.of(id));
        when(repo.findSnapshot(id)).thenReturn(Optional.of(new EmbeddingBackfillRepository.Snapshot("text", null)));
        when(client.encodeForCell(any(), any())).thenThrow(new EmbeddingUnavailableException("down", null));

        EmbeddingBackfillService service = new EmbeddingBackfillService(repo, client, migrationService, 50);
        service.run(null);
        service.backfill(); // must not throw

        verify(repo, never()).setEmbedding(any(), any());
    }

    @Test
    void skipsEntirelyWhileReencodingIsActive() {
        EmbeddingBackfillRepository repo = mock(EmbeddingBackfillRepository.class);
        EmbeddingClient client = mock(EmbeddingClient.class);
        EmbeddingMigrationService migrationService = mock(EmbeddingMigrationService.class);

        when(migrationService.isReencodingActive()).thenReturn(true);

        EmbeddingBackfillService service = new EmbeddingBackfillService(repo, client, migrationService, 50);
        service.run(null); // startup complete, but the reencode gate must still block it
        service.backfill();

        verifyNoInteractions(repo, client);
    }

    @Test
    void skipsEntirelyBeforeStartupIsComplete() {
        EmbeddingBackfillRepository repo = mock(EmbeddingBackfillRepository.class);
        EmbeddingClient client = mock(EmbeddingClient.class);
        EmbeddingMigrationService migrationService = mock(EmbeddingMigrationService.class);

        // isReencodingActive() is deliberately left unstubbed (defaults to false for a Mockito
        // mock): even when the migration service would say "not reencoding", the sweep's first
        // tick can race ApplicationRunner ordering and must not act before run() has fired.
        EmbeddingBackfillService service = new EmbeddingBackfillService(repo, client, migrationService, 50);
        service.backfill();

        verifyNoInteractions(repo, client);
    }
}
