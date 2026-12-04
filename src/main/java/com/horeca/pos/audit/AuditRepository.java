package com.horeca.pos.audit;

import java.util.List;
import java.util.UUID;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

/** Read access to the journal, newest first. */
public interface AuditRepository extends JpaRepository<AuditEvent, Long> {

    List<AuditEvent> findByRestaurantIdOrderByIdDesc(UUID restaurantId, Pageable page);

    List<AuditEvent> findAllByOrderByIdDesc(Pageable page);
}
