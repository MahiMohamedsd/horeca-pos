package com.horeca.pos.licensing;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

public interface ActivationCodeRepository extends JpaRepository<ActivationCode, UUID> {

    Optional<ActivationCode> findByCodeHash(String codeHash);

    /**
     * Single-use consumption in one statement. Two simultaneous attempts on the same code are
     * serialised by the row lock; the second one finds status USED and changes nothing.
     */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
        update ActivationCode c set c.status = :used, c.usedAt = :now, c.usedBy = :userId
        where c.codeHash = :hash and c.restaurantId = :restaurantId and c.status = :issued
          and (c.expiresAt is null or c.expiresAt > :now)""")
    int consume(String hash, UUID restaurantId, UUID userId, Instant now,
                ActivationCode.Status issued, ActivationCode.Status used);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("update ActivationCode c set c.status = :revoked where c.restaurantId = :restaurantId and c.status = :issued")
    int revokeIssued(UUID restaurantId, ActivationCode.Status issued, ActivationCode.Status revoked);
}
