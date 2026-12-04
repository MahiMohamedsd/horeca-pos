package com.horeca.pos.stock;

import com.horeca.pos.audit.AuditService;
import com.horeca.pos.common.ApiException;
import com.horeca.pos.identity.Actor;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * The cashier's decisions on declared losses (FR-ANN-05). Confirming a loss from an order
 * cancellation moves no stock: the goods already left with the order (FR-ANN-07, no double
 * deduction). Confirming a manual loss removes the quantity from stock.
 */
@Service
public class LossService {

    private final LossRepository losses;
    private final StockService stock;
    private final AuditService audit;

    public LossService(LossRepository losses, StockService stock, AuditService audit) {
        this.losses = losses;
        this.stock = stock;
        this.audit = audit;
    }

    @Transactional(readOnly = true)
    public List<Loss> pending(Actor cashier) {
        return losses.findByRestaurantIdAndStatusOrderByDeclaredAtDesc(cashier.restaurantId(), Loss.Status.PENDING);
    }

    @Transactional
    public Loss confirm(Actor cashier, UUID id) {
        Loss l = pendingLoss(cashier, id);
        if (l.getOrigin() == Loss.Origin.MANUAL) {
            stock.move(cashier.restaurantId(), l.getIngredientId(), l.getQuantity().negate(), MovementKind.LOSS,
                new StockService.Ref("loss", l.getId().toString()), l.getReason(), cashier.userId());
        }
        l.decide(Loss.Status.CONFIRMED, cashier.userId());
        audit.ok(cashier.restaurantId(), "LOSS_CONFIRM", "loss", l.getId(), l.getReason());
        return l;
    }

    @Transactional
    public Loss reject(Actor cashier, UUID id, String reason) {
        Loss l = pendingLoss(cashier, id);
        l.decide(Loss.Status.REJECTED, cashier.userId());
        audit.ok(cashier.restaurantId(), "LOSS_REJECT", "loss", l.getId(), reason);
        return l;
    }

    /** Records a loss declared by hand, waiting for confirmation. */
    @Transactional
    public Loss declareManual(Actor staff, UUID ingredientId, String description, java.math.BigDecimal quantity,
                              java.math.BigDecimal value, String reason) {
        return losses.save(Loss.manual(staff.restaurantId(), ingredientId, description, quantity, value, reason, staff.userId()));
    }

    private Loss pendingLoss(Actor cashier, UUID id) {
        Loss l = losses.findByIdAndRestaurantId(id, cashier.restaurantId()).orElseThrow(ApiException::notFound);
        if (l.getStatus() != Loss.Status.PENDING) {
            throw ApiException.conflict("This loss was already decided");
        }
        return l;
    }
}
