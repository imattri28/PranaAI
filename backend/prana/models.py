"""Import every model module so SQLAlchemy metadata (and Alembic autogenerate) sees the full schema."""

from .appointments import models as appointment_models  # noqa: F401
from .audit import models as audit_models  # noqa: F401
from .core.db import Base
from .directory import models as directory_models  # noqa: F401
from .doctors import models as doctor_models  # noqa: F401
from .geo import models as geo_models  # noqa: F401
from .hospitals import models as hospital_models  # noqa: F401
from .identity import models as identity_models  # noqa: F401
from .integrations import models as integration_models  # noqa: F401
from .notifications import models as notification_models  # noqa: F401
from .patients import models as patient_models  # noqa: F401
from .referrals import models as referral_models  # noqa: F401
from .resources import models as resource_models  # noqa: F401
from .triage import models as triage_models  # noqa: F401

metadata = Base.metadata
