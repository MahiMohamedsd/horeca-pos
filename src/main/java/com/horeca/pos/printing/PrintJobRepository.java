package com.horeca.pos.printing;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface PrintJobRepository extends JpaRepository<PrintJob, UUID> {

    Optional<PrintJob> findByIdAndRestaurantId(UUID id, UUID restaurantId);

    List<PrintJob> findByRestaurantIdAndStatusInOrderByCreatedAtAsc(UUID restaurantId, Collection<PrintJob.Status> statuses);

    List<PrintJob> findByRestaurantIdAndRefIdOrderByCreatedAtAsc(UUID restaurantId, UUID refId);

    /** Highest copy number printed so far for a document, to number the next DUPLICATA. */
    Optional<PrintJob> findFirstByRestaurantIdAndKindAndRefIdOrderByCopyNumberDesc(UUID restaurantId, PrintJob.Kind kind, UUID refId);
}
